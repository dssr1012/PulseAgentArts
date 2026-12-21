import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../common/prisma.service';
import { extractLastAmount } from '../common/amount.util';
import { normalizePaymentMethod } from '../common/payment-method.util';
import { TransactionService } from '../transaction/transaction.service';
import { CategorySuggestionService, CategoryDescriptor } from '../category/category-suggestion.service';
import { WhatsappMessageParser, ParsedExpenseMessage } from './whatsapp-message.parser';
import { createWhatsAppProxyAgent, WhatsAppProxyAgent } from './whatsapp-proxy-agent';
import { LlmOrchestratorService } from '../llm/llm-orchestrator.service';
import { CopilotService } from '../projection/copilot.service';
import { SttService } from '../stt/stt.service';
import { VisionService } from '../stt/vision.service';
import { ComprobanteService } from '../comprobante/comprobante.service';
import { CardPaymentService } from '../card-payment/card-payment.service';
import { PayrollService } from '../payroll/payroll.service';
import { ParsedExpenseFromLlm } from '../llm/llm.interface';
import * as fs from 'fs';
import * as path from 'path';
import * as QRCode from 'qrcode';
import { normalizeMessageContent } from '@whiskeysockets/baileys';

interface WhatsappSession {
  userId: string;
  status: 'connecting' | 'connected' | 'disconnected';
  qrCode: string | null;
  phone: string | null;
  sock: any;
  saveCreds: () => Promise<void>;
}

interface InstallmentPurchaseResult {
  reply: string;
  created: boolean;
  transactionId?: string;
  recurringTransactionId?: string;
}

interface InstallmentCard {
  id: string;
  bankName: string;
  lastFourDigits: string;
  cardType?: string | null;
  tag?: string | null;
}

type ResolvedInstallmentCard =
  | { card: InstallmentCard; reply: null }
  | { card: null; reply: string };

@Injectable()
export class WhatsappService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WhatsappService.name);
  private readonly sessions = new Map<string, WhatsappSession>();
  private readonly authDir: string;
  private readonly enabled: boolean;
  private readonly proxyAgent: WhatsAppProxyAgent | undefined;
  // Bounded auto-reconnect state. Tracks reconnect attempts per user inside a
  // rolling 1-hour window and the pending reconnect timers.
  private readonly reconnectAttempts = new Map<string, number[]>();
  private readonly reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private static readonly MAX_RECONNECTS_PER_HOUR = 5;
  private static readonly RECONNECT_WINDOW_MS = 60 * 60 * 1000;
  // Tracks the last media-derived (photo/PDF) transaction per sender so a
  // follow-up text message can be attached to it as the expense's detail.
  private readonly lastMediaExpense = new Map<string, { transactionId: string; at: number }>();
  private static readonly COMMENT_LINK_WINDOW_MS = 3 * 60 * 1000;

  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private transactionService: TransactionService,
    private messageParser: WhatsappMessageParser,
    private categorySuggestionService: CategorySuggestionService,
    private llmOrchestrator: LlmOrchestratorService,
    private copilotService: CopilotService,
    private sttService: SttService,
    private visionService: VisionService,
    private cardPaymentService: CardPaymentService,
    private comprobanteService: ComprobanteService,
    private payrollService: PayrollService,
  ) {
    this.authDir = this.config.get<string>('WHATSAPP_AUTH_DIR', './whatsapp-auth');
    this.enabled = this.config.get<string>('WHATSAPP_ENABLED', 'true') !== 'false';
    this.proxyAgent = createWhatsAppProxyAgent(this.config.get<string>('WHATSAPP_PROXY_URL'));
    if (!fs.existsSync(this.authDir)) {
      fs.mkdirSync(this.authDir, { recursive: true });
    }
  }

  async onModuleInit(): Promise<void> {
    if (this.proxyAgent) {
      this.logger.log(`WhatsApp WS egress routed via proxy ${this.proxyAgent.description}`);
    }
    if (!this.enabled) {
      this.logger.log('WhatsApp disabled via WHATSAPP_ENABLED env');
      return;
    }
    try {
      const entries = fs.readdirSync(this.authDir, { withFileTypes: true });
      const userDirs = entries.filter(e => e.isDirectory() && fs.existsSync(path.join(this.authDir, e.name, 'creds.json')));
      if (userDirs.length === 0) return;
      this.logger.log(`Restoring ${userDirs.length} WhatsApp session(s)...`);
      for (const dir of userDirs) {
        this.startSession(dir.name).catch(err => {
          this.logger.error(`Failed to restore session for ${dir.name}: ${err.message}`);
        });
      }
    } catch (err) {
      this.logger.error(`Failed to scan WhatsApp auth directory: ${err.message}`);
    }
  }

  async connect(userId: string): Promise<{ qrCode: string | null; status: string }> {
    if (!this.enabled) {
      return { qrCode: null, status: 'disabled' };
    }
    const existing = this.sessions.get(userId);
    if (existing && existing.status === 'connected') {
      return { qrCode: null, status: 'connected' };
    }
    if (existing && existing.status === 'connecting') {
      return { qrCode: existing.qrCode, status: 'connecting' };
    }

    // A manual (re)connect supersedes any scheduled auto-reconnect.
    this.clearReconnectTimer(userId);
    await this.startSession(userId);
    const session = this.sessions.get(userId);
    return { qrCode: session?.qrCode || null, status: session?.status || 'connecting' };
  }

  async disconnect(userId: string): Promise<void> {
    const session = this.sessions.get(userId);
    if (session?.sock) {
      try {
        await session.sock.logout();
      } catch {
        try { await session.sock.end(); } catch { /* ignore */ }
      }
    }
    this.sessions.delete(userId);
    this.clearReconnectTimer(userId);
    this.reconnectAttempts.delete(userId);

    const userAuthDir = path.join(this.authDir, userId);
    if (fs.existsSync(userAuthDir)) {
      fs.rmSync(userAuthDir, { recursive: true, force: true });
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: { whatsappPhone: null },
    }).catch(() => { /* ignore */ });
  }

  getStatus(userId: string): { status: string; qrCode: string | null; phone: string | null } {
    const session = this.sessions.get(userId);
    return {
      status: session?.status || 'disconnected',
      qrCode: session?.qrCode || null,
      phone: session?.phone || null,
    };
  }

  async setDefaultCategory(userId: string, categoryId: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { whatsappDefaultCategoryId: categoryId },
    });
  }

  private async startSession(userId: string): Promise<void> {
    const userAuthDir = path.join(this.authDir, userId);
    if (!fs.existsSync(userAuthDir)) {
      fs.mkdirSync(userAuthDir, { recursive: true });
    }

    const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = await import('@whiskeysockets/baileys');
    const { state, saveCreds } = await useMultiFileAuthState(userAuthDir);

    const baileysLogger = {
      level: 'silent',
      info: () => {},
      debug: () => {},
      warn: () => {},
      error: () => {},
      fatal: () => {},
      trace: () => {},
      child: () => baileysLogger,
    };

    const sock = makeWASocket({
      auth: state,
      printQRInTerminal: false,
      logger: baileysLogger as any,
      ...(this.proxyAgent ? { agent: this.proxyAgent.agent } : {}),
    });

    const session: WhatsappSession = {
      userId,
      status: 'connecting',
      qrCode: null,
      phone: null,
      sock,
      saveCreds,
    };
    this.sessions.set(userId, session);

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update: any) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          const qrDataUrl = await QRCode.toDataURL(qr);
          session.qrCode = qrDataUrl;
          session.status = 'connecting';
          this.logger.log(`QR code generated for user ${userId}`);
        } catch (err) {
          this.logger.error(`Failed to generate QR: ${err.message}`);
        }
      }

      if (connection === 'open') {
        session.status = 'connected';
        session.qrCode = null;
        const phone = sock.user?.id?.split(':')[0]?.replace('@s.whatsapp.net', '') || null;
        session.phone = phone;
        this.logger.log(`WhatsApp connected for user ${userId}, phone: ${phone}`);

        await this.prisma.user.update({
          where: { id: userId },
          data: { whatsappPhone: phone },
        }).catch(() => { /* ignore */ });
      }

      if (connection === 'close') {
        const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
        session.status = 'disconnected';
        session.qrCode = null;
        const reason = lastDisconnect?.error?.output?.statusCode;
        const reasonMsg = String(lastDisconnect?.error?.message || '').slice(0, 120);
        this.logger.warn(`WhatsApp disconnected for user ${userId}, reason: ${reason ?? 'unknown'} (${reasonMsg}), reconnect: ${shouldReconnect}`);

        if (!shouldReconnect) {
          // Logged out / banned: stop retrying entirely.
          this.clearReconnectTimer(userId);
          this.sessions.delete(userId);
          return;
        }

        this.scheduleReconnect(userId);
      }
    });

    sock.ev.on('messages.upsert', async (m: any) => {
      try {
        await this.handleMessage(userId, m);
      } catch (err) {
        this.logger.error(`Message handling failed: ${err.message}`);
      }
    });
  }

  private async handleMessage(userId: string, m: any): Promise<void> {
    const messages = m.messages;
    if (!messages || messages.length === 0) return;
    if (m.type !== 'notify') return;

    const expenseGroups = await this.prisma.whatsappGroup.findMany({
      where: { userId },
      select: { groupJid: true, groupName: true },
    });
    if (expenseGroups.length === 0) return;

    const allowedJids = new Set(expenseGroups.map((g) => g.groupJid));

    for (const msg of messages) {
      if (!msg.message) continue;

      const remoteJid = msg.key?.remoteJid || '';
      if (!allowedJids.has(remoteJid)) continue;

      // Unwrap Baileys envelopes (ephemeral / viewOnce / documentWithCaption /
      // edited, etc.). Media and captioned documents arrive nested inside these
      // wrappers, so reading msg.message.* directly misses them.
      const content = normalizeMessageContent(msg.message) || msg.message;

      let text = content.conversation || content.extendedTextMessage?.text || '';
      let visionParsed: ParsedExpenseFromLlm | null = null;

      // Sender identity + message kind, and a diagnostic log so we can see
      // whether a photo/PDF carries a caption or the comment arrives separately.
      const senderJid = msg.key?.participant || remoteJid;
      const isMediaMessage = !!(content.imageMessage || content.documentMessage);
      const incomingCaption = content.imageMessage?.caption || content.documentMessage?.caption || '';
      this.logger.debug(
        `WA msg img=${!!content.imageMessage} doc=${!!content.documentMessage} ` +
        `rawKeys=${Object.keys(msg.message).join(',')} ` +
        `caption=${JSON.stringify(incomingCaption)} text=${JSON.stringify(text.slice(0, 80))}`,
      );

      // Fetch user and circle info early (needed for text, audio, and image paths)
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        include: { circleMemberships: true },
      });
      if (!user?.circleMemberships || user.circleMemberships.length === 0) continue;
      // Multi-circle routing (DEV only): optional target circle via
      // WHATSAPP_DEFAULT_CIRCLE_ID. Ignored in production/UAT (falls back to first).
      const devCircleOverride = process.env.WHATSAPP_DEFAULT_CIRCLE_ID;
      const memberGroupIds = new Set(user.circleMemberships.map((m: any) => m.groupId));
      const circleId =
        process.env.NODE_ENV !== 'production' &&
        devCircleOverride &&
        memberGroupIds.has(devCircleOverride)
          ? devCircleOverride
          : user.circleMemberships[0].groupId;

      // Handle voice notes (audio/PTT messages) via Groq Whisper STT
      const audioMsg = content.audioMessage || content.pttMessage;
      if (!text.trim() && audioMsg) {
        try {
          const { downloadMediaMessage } = await import('@whiskeysockets/baileys');
          const mediaBuffer = await downloadMediaMessage(msg, 'buffer', {}, { logger: this.logger } as any);
          const mimeType = audioMsg.mimetype || 'audio/ogg; codecs=opus';
          this.logger.log('Received voice note, transcribing...');
          const result = await this.sttService.transcribe(mediaBuffer as Buffer, mimeType);
          if (result?.text) {
            text = result.text;
            this.logger.log('Voice note transcribed: "' + text.substring(0, 60) + '..."');
          } else {
            this.logger.warn('Voice note transcription returned no text');
          }
        } catch (err) {
          this.logger.error('Voice note handling failed: ' + (err).message);
        }
      }

      // Handle image messages (receipts/invoices) via Groq Vision
      const imageMsg = content.imageMessage;
      if (!text.trim() && imageMsg) {
        try {
          const { downloadMediaMessage } = await import('@whiskeysockets/baileys');
          const mediaBuffer = await downloadMediaMessage(msg, 'buffer', {}, { logger: this.logger } as any);
          const mimeType = imageMsg.mimetype || 'image/jpeg';
          this.logger.log('Received image, extracting expense via vision...');

          const categories = await this.prisma.category.findMany({
            where: { groupId: circleId },
            select: { name: true },
          });
          const cards = await this.prisma.creditCard.findMany({
            where: { groupId: circleId },
            select: { tag: true, lastFourDigits: true, bankName: true },
          });

          visionParsed = await this.visionService.extractExpense(
            mediaBuffer as Buffer,
            mimeType,
            categories.map((c) => c.name),
            cards.map((c) => ({ ...c, tag: c.tag || undefined })),
            imageMsg.caption || '',
          );

          if (visionParsed) {
            this.logger.log(`Vision extracted expense: ${visionParsed.amount} ${visionParsed.currency} (confidence: ${visionParsed.confidence})`);
          }
        } catch (err) {
          this.logger.error('Image/receipt handling failed: ' + (err).message);
        }
      }

      // Handle PDF documents (comprobantes) via text extraction + LLM
      const docMsg = content.documentMessage;
      if (!text.trim() && !visionParsed && docMsg) {
        const isPdfDoc =
          docMsg.mimetype === 'application/pdf' ||
          (docMsg.fileName || '').toLowerCase().endsWith('.pdf');
        if (isPdfDoc) {
          try {
            const { downloadMediaMessage } = await import('@whiskeysockets/baileys');
            const mediaBuffer = await downloadMediaMessage(msg, 'buffer', {}, { logger: this.logger } as any);
            this.logger.log('Received PDF comprobante, extracting expense...');

            const categories = await this.prisma.category.findMany({
              where: { groupId: circleId },
              select: { name: true },
            });
            const cards = await this.prisma.creditCard.findMany({
              where: { groupId: circleId },
              select: { tag: true, lastFourDigits: true, bankName: true },
            });

            visionParsed = await this.comprobanteService.parseExpenseFromPdf(
              mediaBuffer as Buffer,
              categories.map((c) => c.name),
              cards.map((c) => ({ ...c, tag: c.tag || undefined })),
              docMsg.fileName || 'comprobante.pdf',
            );

            if (visionParsed) {
              if (!visionParsed.description) {
                visionParsed.description = 'Gasto desde comprobante PDF';
              }
              this.logger.log(`PDF comprobante parsed: ${visionParsed.amount} ${visionParsed.currency} (confidence: ${visionParsed.confidence})`);
            }
          } catch (docErr: any) {
            this.logger.error('PDF comprobante handling failed: ' + docErr.message);
            const errBody = typeof docErr?.getResponse === 'function' ? docErr.getResponse() : null;
            const reply = errBody?.errorCode === 'COMPROBANTE_NO_TEXT'
              ? 'No pude leer el PDF (parece escaneado). Mandame una foto del comprobante.'
              : 'No pude procesar el PDF. Intenta de nuevo o carga el gasto manualmente.';
            await this.sendReply(userId, msg.key.remoteJid, reply);
          }
        }
      }

      // Caption/comment the user attached to the photo or PDF. Used below to
      // augment the transaction detail so the user's note is not lost.
      const mediaCaption = (imageMsg?.caption || docMsg?.caption || '').trim();

      if (!text.trim() && !visionParsed) continue;

      // Check if this is a card payment message (e.g. "pague tarjeta visa 50000")
      const cardPaymentResult = await this.tryHandleCardPayment(userId, circleId, text);
      if (cardPaymentResult) {
        await this.sendReply(userId, msg.key.remoteJid, cardPaymentResult);
        this.logger.log(`Card payment handled via WhatsApp: ${text.substring(0, 60)}`);
        continue;
      }

      // Payroll: a bank transfer receipt -> record a payroll payment (+ hours)
      // for the employee whose CBU/alias matches the destination.
      let transferUnmatched = false;
      if (
        visionParsed &&
        (visionParsed.isBankTransfer || visionParsed.destinationCbu || visionParsed.destinationAlias)
      ) {
        const payroll = await this.tryHandlePayrollTransfer(circleId, userId, visionParsed);
        if (payroll) {
          await this.sendReply(
            userId,
            msg.key.remoteJid,
            `Pago de sueldo cargado: $${payroll.amount} para ${payroll.employeeName}` +
              (payroll.hours > 0 ? ` (${payroll.hours} hs)` : '') +
              '.',
          );
          this.logger.log(
            `Payroll payment from transfer for ${payroll.employeeName}: $${payroll.amount} (${payroll.hours} hs)`,
          );
          continue;
        }
        transferUnmatched = true;
      }

      // If vision already parsed the expense, use it directly; otherwise parse text
      let parsed: ParsedExpenseMessage | null = null;

      if (visionParsed && visionParsed.amount > 0 && visionParsed.confidence >= 0.5) {
        parsed = {
          amount: visionParsed.amount,
          description: visionParsed.description || 'Gasto desde foto',
          currency: visionParsed.currency,
          paymentMethod: normalizePaymentMethod(visionParsed.paymentMethod),
          cardIdentifier: visionParsed.cardIdentifier,
          categoryName: visionParsed.category,
          merchantName: visionParsed.merchantName,
          transactionDate: visionParsed.transactionDate,
          transactionType: visionParsed.transactionType || 'expense',
        };
        this.logger.log(`Expense from photo: ${parsed.amount} ${parsed.currency} at ${parsed.merchantName || 'unknown merchant'}`);
      } else {
        // Hybrid parsing: regex first, LLM fallback
        parsed = this.messageParser.parse(text);

      if (!parsed) {
        // Regex parser failed — try LLM
        try {
          const categories = await this.prisma.category.findMany({
            where: { groupId: circleId },
            select: { name: true },
          });
          const cards = await this.prisma.creditCard.findMany({
            where: { groupId: circleId },
            select: { tag: true, lastFourDigits: true, bankName: true },
          });

          const llmParsed = await this.llmOrchestrator.parseExpenseMessage(
            text,
            categories.map((c) => c.name),
            cards.map((c) => ({ ...c, tag: c.tag || undefined })),
          );

          if (llmParsed && llmParsed.amount > 0 && llmParsed.confidence >= 0.5) {
            const llmTransactionType = llmParsed.transactionType || 'expense';
            const llmHasInstallments =
              llmTransactionType === 'expense' &&
              typeof llmParsed.installments === 'number' &&
              llmParsed.installments >= 1 &&
              typeof llmParsed.installmentAmount === 'number' &&
              llmParsed.installmentAmount > 0;
            parsed = {
              amount: llmHasInstallments ? llmParsed.installmentAmount! : llmParsed.amount,
              description: llmParsed.description || 'Gasto WhatsApp',
              currency: llmParsed.currency,
              paymentMethod: llmHasInstallments ? 'card' : normalizePaymentMethod(llmParsed.paymentMethod),
              cardIdentifier: llmParsed.cardIdentifier,
              categoryName: llmParsed.category,
              merchantName: llmParsed.merchantName,
              transactionDate: llmParsed.transactionDate,
              transactionType: llmTransactionType,
              installments: llmHasInstallments ? llmParsed.installments : undefined,
              installmentAmount: llmHasInstallments ? llmParsed.installmentAmount : undefined,
              totalAmount: llmHasInstallments
                ? (llmParsed.totalAmount ?? Math.round(llmParsed.installmentAmount! * llmParsed.installments! * 100) / 100)
                : undefined,
            };
            this.logger.log(`LLM parsed expense from WhatsApp: ${parsed.amount} ${parsed.currency} (confidence: ${llmParsed.confidence})`);
          }
        } catch (llmErr) {
          this.logger.warn(`LLM fallback parsing failed: ${llmErr.message}`);
        }
      // Check if this is an analysis request (not an expense)
      if (!parsed && this.copilotService.isAnalysisRequest(text)) {
        try {
          const analysisResponse = await this.copilotService.askWhatsApp(circleId, text);
          await this.sendReply(userId, msg.key.remoteJid, analysisResponse);
          this.logger.log(`WhatsApp analysis response sent for: ${text.substring(0, 50)}`);
        } catch (err) {
          this.logger.error(`WhatsApp analysis failed: ${err.message}`);
        }
        continue;
      }
      }
      }

      if (!parsed) {
        // A plain text message that isn't an expense may be a comment the user
        // sent right after a photo/PDF. Attach it to that receipt's detail
        // instead of dropping it.
        if (!visionParsed && !isMediaMessage && text.trim()) {
          const linked = await this.tryAppendCommentToRecentMediaExpense(
            userId,
            circleId,
            senderJid,
            text.trim(),
          );
          if (linked) {
            await this.sendReply(
              userId,
              msg.key.remoteJid,
              `Comentario agregado al último gasto: "${text.trim()}"`,
            );
            this.logger.log(`Follow-up comment attached to last media expense: ${text.substring(0, 60)}`);
          }
        }
        continue;
      }

      // Append the user's WhatsApp caption/comment to the transaction detail so
      // it is not lost: the auto-detected description stays first, e.g.
      // "TOLDOS VIOLETA SA — kiosko guarda TOLDOS". Generic placeholders are
      // replaced by the caption instead of being duplicated.
      if (mediaCaption) {
        const base = (parsed.description || '').trim();
        const genericBases = ['Gasto desde foto', 'Gasto desde comprobante PDF', 'Gasto WhatsApp'];
        if (!base || genericBases.includes(base)) {
          parsed.description = mediaCaption;
        } else if (!base.toLowerCase().includes(mediaCaption.toLowerCase())) {
          parsed.description = `${base} — ${mediaCaption}`;
        }
      }

      try {
        const explicitCategory =
          this.messageParser.extractExplicitCategory(text) ||
          this.messageParser.extractExplicitCategory(mediaCaption);
        const categoryId = await this.resolveCategory(
          userId,
          circleId,
          text || mediaCaption,
          {
            merchantName: parsed.merchantName,
            description: parsed.description,
          },
          {
            explicitCategory,
            fallbackCategory: parsed.categoryName,
          },
        );

        const senderName = msg.key?.fromMe
          ? ''
          : (msg.pushName ? `${msg.pushName}: ` : '');

        // Money coming IN (a deposit, incoming transfer, credited salary, etc.)
        // must be booked as income, never as an expense.
        if (parsed.transactionType === 'income') {
          const created = await this.transactionService.createIncome(userId, circleId, {
            amount: parsed.amount,
            currency: parsed.currency,
            categoryId,
            description: senderName + parsed.description,
            merchantName: parsed.merchantName,
            incomeDate: parsed.transactionDate || new Date().toISOString(),
            paymentMethod: 'cash',
            source: 'whatsapp' as any,
            confirmationStatus: 'pending_confirmation',
          });
          await this.sendReply(
            userId,
            msg.key.remoteJid,
            `Ingreso cargado: $${parsed.amount} en "${parsed.description}" (pendiente de confirmación)`,
          );
          this.logger.log(`Income created via WhatsApp for user ${userId}: ${created.id}`);
          if (isMediaMessage) {
            this.rememberMediaExpense(userId, circleId, senderJid, created.id);
          }
          continue;
        }

        // Installment purchases must always be tied to a credit card and create
        // a recurring plan plus the first installment transaction.
        if (parsed.installments && parsed.installments >= 1 && (parsed.installmentAmount ?? parsed.amount) > 0) {
          const installmentResult = await this.handleInstallmentPurchase({
            userId,
            circleId,
            parsed,
            categoryId,
            description: senderName + parsed.description,
          });
          await this.sendReply(userId, msg.key.remoteJid, installmentResult.reply);
          if (installmentResult.created) {
            this.logger.log(`Installment purchase created via WhatsApp for user ${userId}: ${installmentResult.transactionId}`);
            if (isMediaMessage && installmentResult.transactionId) {
              this.rememberMediaExpense(userId, circleId, senderJid, installmentResult.transactionId);
            }
          }
          continue;
        }

        let paymentMethod: 'cash' | 'card' = parsed.paymentMethod;
        let cardId: string | undefined;

        if (parsed.paymentMethod === 'card') {
          if (parsed.cardIdentifier) {
            const isFourDigits = /^\d{4}$/.test(parsed.cardIdentifier);
            const card = await this.prisma.creditCard.findFirst({
              where: isFourDigits
                ? { groupId: circleId, lastFourDigits: parsed.cardIdentifier }
                : { groupId: circleId, tag: { equals: parsed.cardIdentifier, mode: 'insensitive' as any } },
            });
            if (card) {
              cardId = card.id;
            } else {
              paymentMethod = 'cash';
            }
          } else {
            const userCards = await this.prisma.creditCard.findMany({
              where: { groupId: circleId },
              select: { id: true },
            });
            if (userCards.length === 1) {
              cardId = userCards[0].id;
            } else {
              paymentMethod = 'cash';
            }
          }
        }

        const created = await this.transactionService.createExpense(userId, circleId, {
          amount: parsed.amount,
          currency: parsed.currency,
          categoryId,
          description: senderName + parsed.description,
          merchantName: parsed.merchantName,
          source: 'whatsapp' as any,
          confirmationStatus: 'pending_confirmation',
          transactionDate: parsed.transactionDate || new Date().toISOString(),
          paymentMethod,
          cardId,
        });

        const paymentLabel = paymentMethod === 'card' && cardId ? ' (tarjeta)' : ' (efectivo)';
        const unmatchedNote = transferUnmatched
          ? ' No encontré un empleado con ese CBU/alias; lo guardé como gasto.'
          : '';
        await this.sendReply(
          userId,
          msg.key.remoteJid,
          `Gasto cargado: $${parsed.amount} en "${parsed.description}"${paymentLabel} (pendiente de confirmación)${unmatchedNote}`,
        );
        this.logger.log(`Expense created via WhatsApp for user ${userId}: ${created.id}`);
        if (isMediaMessage) {
          this.rememberMediaExpense(userId, circleId, senderJid, created.id);
        }
      } catch (err) {
        this.logger.error(`Failed to create expense from WhatsApp: ${err.message}`);
      }
    }
  }

  async listWhatsappGroups(userId: string): Promise<{ id: string; name: string; isExpenseGroup: boolean }[]> {
    const session = this.sessions.get(userId);
    if (!session?.sock || session.status !== 'connected') {
      return [];
    }

    let groups: any[] = [];
    try {
      groups = await session.sock.groupFetchAllParticipating();
    } catch (err) {
      this.logger.error(`Failed to fetch WhatsApp groups: ${err.message}`);
      return [];
    }

    const expenseGroups = await this.prisma.whatsappGroup.findMany({
      where: { userId },
      select: { groupJid: true },
    });
    const expenseJids = new Set(expenseGroups.map((g) => g.groupJid));

    return Object.entries(groups).map(([jid, meta]: [string, any]) => ({
      id: jid,
      name: meta.subject || meta.name || jid,
      isExpenseGroup: expenseJids.has(jid),
    }));
  }

  async getExpenseGroups(userId: string): Promise<{ id: string; groupJid: string; groupName: string | null }[]> {
    return this.prisma.whatsappGroup.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async addExpenseGroup(userId: string, groupJid: string, groupName?: string): Promise<void> {
    await this.prisma.whatsappGroup.upsert({
      where: { userId_groupJid: { userId, groupJid } },
      update: { groupName },
      create: { userId, groupJid, groupName },
    });
  }

  async removeExpenseGroup(userId: string, groupJid: string): Promise<void> {
    await this.prisma.whatsappGroup.deleteMany({
      where: { userId, groupJid },
    });
  }

  /**
   * If a bank-transfer receipt's destination CBU/alias matches a domestic
   * employee, record a payroll payment for the amount and a work log with
   * hours = amount / hourly rate. Returns null when no employee matches.
   */
  private async tryHandlePayrollTransfer(
    circleId: string,
    userId: string,
    parsed: ParsedExpenseFromLlm,
  ): Promise<{ employeeName: string; amount: number; hours: number } | null> {
    const cbu = (parsed.destinationCbu || '').replace(/\D/g, '');
    const alias = (parsed.destinationAlias || '').trim().toLowerCase();
    if ((!cbu && !alias) || !(parsed.amount > 0)) return null;

    const employees = await this.prisma.domesticEmployee.findMany({
      where: { groupId: circleId },
      select: { id: true, name: true, hourlyRate: true, cbu: true, alias: true },
    });

    const employee = employees.find(
      (e) =>
        (cbu.length > 0 && (e.cbu || '').replace(/\D/g, '') === cbu) ||
        (alias.length > 0 && (e.alias || '').trim().toLowerCase() === alias),
    );
    if (!employee) return null;

    const amount = parsed.amount;
    const rate = Number(employee.hourlyRate);
    const hours = rate > 0 ? Math.round((amount / rate) * 100) / 100 : 0;
    const date = this.parseReceiptDate(parsed.transactionDate);

    await this.payrollService.createPaymentFromTransfer(circleId, userId, {
      employeeId: employee.id,
      date,
      amount,
      note: 'Transferencia (WhatsApp)',
    });

    if (hours > 0) {
      await this.prisma.domesticWorkLog.upsert({
        where: { employeeId_date: { employeeId: employee.id, date } },
        create: {
          groupId: circleId,
          employeeId: employee.id,
          date,
          hours,
          note: 'Pago por transferencia',
        },
        update: { hours: { increment: hours } },
      });
    }

    return { employeeName: employee.name, amount, hours };
  }

  private parseReceiptDate(raw?: string): Date {
    if (raw) {
      const d = new Date(raw);
      if (!isNaN(d.getTime())) return d;
    }
    return new Date();
  }

  private async handleInstallmentPurchase(params: {
    userId: string;
    circleId: string;
    parsed: ParsedExpenseMessage;
    categoryId: string;
    description: string;
  }): Promise<InstallmentPurchaseResult> {
    const { userId, circleId, parsed, categoryId, description } = params;
    const installments = Math.trunc(Number(parsed.installments));
    const rawInstallmentAmount = Number(parsed.installmentAmount ?? parsed.amount);
    const rawTotalAmount = Number(parsed.totalAmount ?? rawInstallmentAmount * installments);
    const installmentAmount = Math.round(rawInstallmentAmount * 100) / 100;
    const totalAmount = Math.round(rawTotalAmount * 100) / 100;

    if (
      !Number.isInteger(installments) ||
      installments < 1 ||
      !(installmentAmount > 0) ||
      !(totalAmount > 0)
    ) {
      return { reply: 'No pude interpretar la compra en cuotas. No cargué nada.', created: false };
    }

    const cards = await this.prisma.creditCard.findMany({
      where: { groupId: circleId, cardMode: 'credit' },
      select: { id: true, bankName: true, cardType: true, lastFourDigits: true, tag: true },
    });
    const resolution = this.resolveInstallmentCard(cards, parsed.cardIdentifier);
    if (resolution.card === null) {
      return { reply: resolution.reply, created: false };
    }
    const card = resolution.card;

    const purchaseDate = this.parseReceiptDate(parsed.transactionDate);
    const dayOfMonth = purchaseDate.getDate();
    const nextExecutionDate = installments > 1 ? this.addMonths(purchaseDate, 1) : null;
    const planDescription = description || 'Gasto WhatsApp';
    const merchantName = parsed.merchantName ?? null;

    try {
      const created = await this.prisma.$transaction(async (tx: any) => {
        const recurring = await tx.recurringTransaction.create({
          data: {
            groupId: circleId,
            userId,
            type: 'expense',
            description: planDescription,
            merchantName,
            amount: installmentAmount,
            currency: parsed.currency as any,
            categoryId,
            paymentMethod: 'card',
            cardId: card.id,
            frequency: 'monthly',
            interval: 1,
            dayOfMonth,
            startDate: purchaseDate,
            lastExecutionDate: purchaseDate,
            nextExecutionDate,
            isActive: installments > 1,
            totalInstallments: installments,
            currentInstallment: 1,
            originalAmount: totalAmount,
          },
        });

        const transaction = await tx.transaction.create({
          data: {
            groupId: circleId,
            userId,
            type: 'expense',
            amount: installmentAmount,
            currency: parsed.currency as any,
            categoryId,
            description: planDescription,
            merchantName,
            source: 'whatsapp' as any,
            confirmationStatus: 'pending_confirmation',
            transactionDate: purchaseDate,
            paymentMethod: 'card',
            cardId: card.id,
            recurringTransactionId: recurring.id,
            installmentNumber: 1,
          },
        });

        return { recurring, transaction };
      });

      const reply = this.formatInstallmentReply({
        description: parsed.description,
        installments,
        installmentAmount,
        totalAmount,
        card,
      });

      this.logger.log(
        `Installment plan created via WhatsApp for user ${userId}: ${installments}x ${installmentAmount} ` +
          `(transaction ${created.transaction.id}, plan ${created.recurring.id})`,
      );

      return {
        reply,
        created: true,
        transactionId: created.transaction.id,
        recurringTransactionId: created.recurring.id,
      };
    } catch (err: any) {
      this.logger.error(`Failed to create installment purchase from WhatsApp: ${err?.message}`);
      return { reply: 'No pude guardar la compra en cuotas. Intentá de nuevo.', created: false };
    }
  }

  private resolveInstallmentCard(cards: InstallmentCard[], cardIdentifier?: string): ResolvedInstallmentCard {
    if (cardIdentifier) {
      const matches = cards.filter((card) => this.cardMatchesIdentifier(card, cardIdentifier));
      if (matches.length === 1) return { card: matches[0], reply: null };
      if (matches.length > 1) {
        return {
          card: null,
          reply: `Tengo varias tarjetas de crédito que coinciden con "${cardIdentifier}". ¿Cuál usaste? ${this.formatCardList(matches)}.`,
        };
      }
      return {
        card: null,
        reply: `No encontré la tarjeta "${cardIdentifier}" entre tus tarjetas de crédito. No cargué la compra en cuotas.`,
      };
    }

    if (cards.length === 1) return { card: cards[0], reply: null };
    if (cards.length === 0) {
      return {
        card: null,
        reply: 'No tenés tarjetas de crédito cargadas. No cargué la compra en cuotas.',
      };
    }
    return {
      card: null,
      reply: `Tengo varias tarjetas de crédito cargadas. ¿Con cuál hiciste la compra? ${this.formatCardList(cards)}.`,
    };
  }

  private cardMatchesIdentifier(card: InstallmentCard, identifier: string): boolean {
    const normalizedId = this.normalizeCardText(identifier);
    if (!normalizedId) return false;
    if (/^\d{4}$/.test(normalizedId)) return card.lastFourDigits === normalizedId;

    const normalizedCardType = this.normalizeCardText(card.cardType);
    const aliases: string[] = [];
    if (normalizedCardType.includes('american express') || normalizedCardType.includes('americanexpress')) {
      aliases.push('american express', 'amex');
    }

    const haystack = [card.tag, card.bankName, card.cardType, card.lastFourDigits, ...aliases]
      .filter((value) => value !== null && value !== undefined && value !== '')
      .map((value) => this.normalizeCardText(String(value)))
      .join(' ');
    const hayTokens = new Set(haystack.split(' ').filter(Boolean));
    const idTokens = normalizedId.split(' ').filter(Boolean);
    return idTokens.length > 0 && idTokens.every((token) => hayTokens.has(token));
  }

  private normalizeCardText(value?: string | null): string {
    if (!value) return '';
    return value
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[_-]+/g, ' ')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\b(?:tarjeta|de|del|credito|la|el|mi|con|banco|bank)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private formatCardLabel(card: InstallmentCard): string {
    const name = card.bankName || card.tag || 'Tarjeta';
    return `${name} •••• ${card.lastFourDigits}`;
  }

  private formatCardList(cards: InstallmentCard[]): string {
    return cards.map((card) => this.formatCardLabel(card)).join(', ');
  }

  private formatMoney(amount: number): string {
    const rounded = Math.round((amount + Number.EPSILON) * 100) / 100;
    const [integerPart, decimalPart] = rounded.toFixed(2).split('.');
    const withThousands = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return decimalPart === '00' ? `$${withThousands}` : `$${withThousands},${decimalPart}`;
  }

  private formatInstallmentReply(params: {
    description: string;
    installments: number;
    installmentAmount: number;
    totalAmount: number;
    card: InstallmentCard;
  }): string {
    const { description, installments, installmentAmount, totalAmount, card } = params;
    const installmentLabel = installments === 1 ? 'cuota' : 'cuotas';
    const base =
      `Compra en cuotas cargada: "${description}" — ${installments} ${installmentLabel} ` +
      `de ${this.formatMoney(installmentAmount)} (total ${this.formatMoney(totalAmount)}) ` +
      `con ${this.formatCardLabel(card)}. Cuota 1/${installments} pendiente de confirmación`;

    if (installments <= 1) return `${base}.`;
    const remaining = installments - 1;
    const remainingText = remaining === 1
      ? 'la 1 restante queda programada mensual'
      : `las ${remaining} restantes quedan programadas mensuales`;
    return `${base}; ${remainingText}.`;
  }

  private addMonths(date: Date, months: number): Date {
    const result = new Date(date);
    const day = result.getDate();
    result.setDate(1);
    result.setMonth(result.getMonth() + months);
    const lastDay = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
    result.setDate(Math.min(day, lastDay));
    return result;
  }

  private async tryHandleCardPayment(
    userId: string,
    circleId: string,
    text: string,
  ): Promise<string | null> {
    // Match patterns like: "pago tarjeta 50000", "pague tarjeta visa 50000", "pagué la tarjeta 50000"
    const lower = text.toLowerCase().trim();
    if (!lower.startsWith("pago") && !lower.startsWith("pague") && !lower.startsWith("pagu\u00e9")) return null;

    // Extract the last amount-like token. Accept both decimal formats:
    // 1931508.44 (dot decimal) and 1.931.508,44 (Argentine thousands/decimal).
    const amount = extractLastAmount(text);
    if (amount === null || amount < 1) return null;

    // Try to find the card by tag or bank name in the message
    const cards = await this.prisma.creditCard.findMany({
      where: { groupId: circleId, cardMode: "credit" },
    });
    if (cards.length === 0) return null;

    let matchedCard = null;
    for (const card of cards) {
      const tag = card.tag?.toLowerCase() || "";
      const bank = card.bankName.toLowerCase();
      const last4 = card.lastFourDigits;
      if (
        (tag && lower.includes(tag)) ||
        (bank && lower.includes(bank)) ||
        lower.includes(last4)
      ) {
        matchedCard = card;
        break;
      }
    }

    // If only one credit card, use it
    if (!matchedCard && cards.length === 1) {
      matchedCard = cards[0];
    }

    if (!matchedCard) {
      return `No pude identificar la tarjeta. Tarjetas disponibles: ${cards.map((c) => c.tag || c.bankName).join(", ")}`;
    }

    try {
      await this.cardPaymentService.createPayment(
        userId,
        circleId,
        matchedCard.id,
        {
          amount,
          currency: "ARS",
          paymentDate: new Date().toISOString(),
          description: `Pago de tarjeta via WhatsApp`,
        },
        "whatsapp",
      );

      return `Pago de tarjeta registrado: ${amount} en ${matchedCard.bankName} ${matchedCard.lastFourDigits}${matchedCard.tag ? " (" + matchedCard.tag + ")" : ""}`;
    } catch (err) {
      this.logger.error(`Failed to create card payment from WhatsApp: ${err.message}`);
      return `Error al registrar el pago: ${err.message}`;
    }
  }

  private async resolveCategory(
    userId: string,
    circleId: string,
    keywordText: string,
    descriptor: CategoryDescriptor,
    options: { explicitCategory?: string; fallbackCategory?: string } = {},
  ): Promise<string> {
    const { explicitCategory, fallbackCategory } = options;

    if (explicitCategory) {
      const cat = await this.prisma.category.findFirst({
        where: { groupId: circleId, name: { equals: explicitCategory, mode: 'insensitive' as any } },
      });
      if (cat) return cat.id;
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user?.whatsappDefaultCategoryId) {
      const cat = await this.prisma.category.findFirst({
        where: { id: user.whatsappDefaultCategoryId, groupId: circleId },
      });
      if (cat) return cat.id;
    }

    try {
      const learned = await this.categorySuggestionService.suggestCategory(circleId, descriptor);
      if (learned) {
        const cat = await this.prisma.category.findFirst({
          where: { id: learned.categoryId, groupId: circleId },
        });
        if (cat) return cat.id;
      }
    } catch (err) {
      this.logger.warn(`Learned category suggestion failed: ${err.message}`);
    }

    // Automatic categories guessed from a photo/LLM must not override a
    // learned rule or a past manual label for the same descriptor.
    if (fallbackCategory) {
      const cat = await this.prisma.category.findFirst({
        where: { groupId: circleId, name: { equals: fallbackCategory, mode: 'insensitive' as any } },
      });
      if (cat) return cat.id;
    }

    const suggested = this.messageParser.suggestCategory(keywordText);
    if (suggested) {
      const cat = await this.prisma.category.findFirst({
        where: { groupId: circleId, name: { equals: suggested, mode: 'insensitive' } },
      });
      if (cat) return cat.id;
    }

    const defaultCat = await this.prisma.category.findFirst({
      where: { groupId: circleId, isDefault: true },
    });
    if (defaultCat) return defaultCat.id;

    const anyCat = await this.prisma.category.findFirst({
      where: { groupId: circleId },
    });
    if (anyCat) return anyCat.id;

    const created = await this.prisma.category.create({
      data: { groupId: circleId, name: 'General', icon: '📦' },
    });
    return created.id;
  }

  private async sendReply(userId: string, jid: string, text: string): Promise<void> {
    const session = this.sessions.get(userId);
    if (!session?.sock || session.status !== 'connected') return;
    try {
      await session.sock.sendMessage(jid, { text });
    } catch (err) {
      this.logger.error(`Failed to send WhatsApp reply: ${err.message}`);
    }
  }

  /** Remember the most recent photo/PDF expense so a follow-up text can be
   *  attached to its detail. */
  private rememberMediaExpense(userId: string, circleId: string, senderJid: string, transactionId: string): void {
    this.lastMediaExpense.set(`${userId}:${circleId}:${senderJid}`, { transactionId, at: Date.now() });
  }

  /** Append a follow-up text comment to the last media expense's description. */
  private async tryAppendCommentToRecentMediaExpense(
    userId: string,
    circleId: string,
    senderJid: string,
    comment: string,
  ): Promise<boolean> {
    const key = `${userId}:${circleId}:${senderJid}`;
    const rec = this.lastMediaExpense.get(key);
    if (!rec) return false;
    if (Date.now() - rec.at > WhatsappService.COMMENT_LINK_WINDOW_MS) {
      this.lastMediaExpense.delete(key);
      return false;
    }
    const tx = await this.prisma.transaction.findUnique({
      where: { id: rec.transactionId },
      select: { description: true },
    });
    if (!tx) {
      this.lastMediaExpense.delete(key);
      return false;
    }
    const base = (tx.description || '').trim();
    const alreadyIncluded = base.toLowerCase().includes(comment.toLowerCase());
    if (!alreadyIncluded) {
      const newDesc = base ? `${base} — ${comment}` : comment;
      await this.prisma.transaction.update({
        where: { id: rec.transactionId },
        data: { description: newDesc },
      });
    }
    this.lastMediaExpense.delete(key); // consume so we don't append twice
    return true;
  }

  private clearReconnectTimer(userId: string): void {
    const timer = this.reconnectTimers.get(userId);
    if (timer) {
      clearTimeout(timer);
      this.reconnectTimers.delete(userId);
    }
  }

  /**
   * Bounded auto-reconnect.
   *
   * The old code retried every 3 seconds with no limit, which hammered the
   * WhatsApp servers and triggered a 405 "Connection Failure" ban. We now allow
   * at most MAX_RECONNECTS_PER_HOUR attempts per user inside a rolling 1-hour
   * window, using exponential backoff inside that budget. When the budget is
   * exhausted we stop retrying until the oldest attempt ages out of the window,
   * so we never exceed 5 attempts in any given hour.
   */
  private scheduleReconnect(userId: string): void {
    // Never stack multiple pending reconnect timers for the same user.
    if (this.reconnectTimers.has(userId)) return;

    const now = Date.now();
    const recent = (this.reconnectAttempts.get(userId) || []).filter(
      (ts) => now - ts < WhatsappService.RECONNECT_WINDOW_MS,
    );
    this.reconnectAttempts.set(userId, recent);

    if (recent.length >= WhatsappService.MAX_RECONNECTS_PER_HOUR) {
      const oldest = recent[0];
      const waitMs = Math.max(oldest + WhatsappService.RECONNECT_WINDOW_MS - now, 1000);
      this.logger.warn(
        `WhatsApp reconnect cap reached for user ${userId} ` +
          `(${recent.length}/${WhatsappService.MAX_RECONNECTS_PER_HOUR} attempts in the last hour). ` +
          `Backing off; next attempt in ${Math.round(waitMs / 1000)}s.`,
      );
      const timer = setTimeout(() => {
        this.reconnectTimers.delete(userId);
        this.runReconnect(userId);
      }, waitMs);
      this.reconnectTimers.set(userId, timer);
      return;
    }

    const backoffMs = Math.min(3000 * Math.pow(2, recent.length), 60000);
    this.logger.log(
      `Scheduling WhatsApp reconnect for user ${userId} in ${Math.round(backoffMs / 1000)}s ` +
        `(attempt ${recent.length + 1}/${WhatsappService.MAX_RECONNECTS_PER_HOUR} this hour).`,
    );
    const timer = setTimeout(() => {
      this.reconnectTimers.delete(userId);
      this.runReconnect(userId);
    }, backoffMs);
    this.reconnectTimers.set(userId, timer);
  }

  private runReconnect(userId: string): void {
    const attempts = this.reconnectAttempts.get(userId) || [];
    attempts.push(Date.now());
    this.reconnectAttempts.set(userId, attempts);
    this.startSession(userId).catch((err) => {
      this.logger.error(`WhatsApp reconnect failed for user ${userId}: ${err?.message}`);
    });
  }

  async onModuleDestroy(): Promise<void> {
    for (const timer of this.reconnectTimers.values()) {
      clearTimeout(timer);
    }
    this.reconnectTimers.clear();
    for (const [userId, session] of this.sessions) {
      try {
        if (session.sock) await session.sock.end();
      } catch { /* ignore */ }
      this.logger.log(`WhatsApp session closed for user ${userId}`);
    }
    this.sessions.clear();
  }
}
