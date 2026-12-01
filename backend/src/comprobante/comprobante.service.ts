import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { LlmOrchestratorService } from '../llm/llm-orchestrator.service';
import { ParsedExpenseFromLlm } from '../llm/llm.interface';

@Injectable()
export class ComprobanteService {
  private readonly logger = new Logger(ComprobanteService.name);

  constructor(private llmOrchestrator: LlmOrchestratorService) {}

  /**
   * Extract expense data from a PDF comprobante (receipt/invoice/bill).
   * Extracts the text layer with pdf-parse, then parses it with the LLM.
   * Throws COMPROBANTE_NO_TEXT for scanned PDFs without a text layer.
   */
  async parseExpenseFromPdf(
    fileBuffer: Buffer,
    availableCategories: string[],
    availableCards: Array<{ tag?: string; lastFourDigits: string; bankName: string }>,
    fileName = 'comprobante.pdf',
  ): Promise<ParsedExpenseFromLlm | null> {
    let text = '';
    try {
      const pdfParse = require('pdf-parse');
      // Wrap in a fresh Uint8Array: small Buffers come from Node's pooled
      // allocator (byteOffset != 0) which breaks pdf.js xref seeks.
      const pdfData = await pdfParse(new Uint8Array(fileBuffer));
      text = ((pdfData && pdfData.text) || '').trim();
    } catch (err) {
      this.logger.error('PDF text extraction failed: ' + (err as Error).message);
      throw new BadRequestException({
        errorCode: 'COMPROBANTE_READ_FAILED',
        message: 'Could not read the PDF file',
      });
    }

    if (text.length < 40) {
      throw new BadRequestException({
        errorCode: 'COMPROBANTE_NO_TEXT',
        message: 'PDF appears to be scanned (no extractable text). Send a photo instead.',
      });
    }

    this.logger.log(`PDF comprobante text extracted (${text.length} chars), parsing with LLM...`);
    return this.llmOrchestrator.parseComprobanteText(
      text,
      fileName,
      availableCategories,
      availableCards,
    );
  }
}
