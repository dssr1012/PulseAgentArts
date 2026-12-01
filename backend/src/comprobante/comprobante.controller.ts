import {
  Controller,
  Post,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiConsumes } from '@nestjs/swagger';
import { ComprobanteService } from './comprobante.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CircleMembershipGuard } from '../auth/guards/circle-membership.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../common/prisma.service';

@ApiTags('Comprobante')
@Controller('comprobante')
@UseGuards(JwtAuthGuard, CircleMembershipGuard)
@ApiBearerAuth()
export class ComprobanteController {
  constructor(
    private readonly comprobanteService: ComprobanteService,
    private readonly prisma: PrismaService,
  ) {}

  @Post('parse')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Parse a PDF comprobante (receipt/invoice/bill) into an expense draft' })
  async parseComprobante(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser('circleId') circleId: string,
  ) {
    if (!file) {
      throw new BadRequestException({
        errorCode: 'COMPROBANTE_FILE_REQUIRED',
        message: 'PDF file is required',
      });
    }

    const isPdf =
      file.mimetype === 'application/pdf' ||
      (file.originalname || '').toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      throw new BadRequestException({
        errorCode: 'COMPROBANTE_INVALID_FILE',
        message: 'Only PDF files are supported',
      });
    }

    const categories = await this.prisma.category.findMany({
      where: { groupId: circleId },
      select: { name: true },
    });
    const cards = await this.prisma.creditCard.findMany({
      where: { groupId: circleId },
      select: { tag: true, lastFourDigits: true, bankName: true },
    });

    const parsed = await this.comprobanteService.parseExpenseFromPdf(
      file.buffer,
      categories.map((c) => c.name),
      cards.map((c) => ({ ...c, tag: c.tag || undefined })),
      file.originalname || 'comprobante.pdf',
    );

    if (!parsed || parsed.amount <= 0) {
      throw new BadRequestException({
        errorCode: 'COMPROBANTE_PARSE_FAILED',
        message: 'Could not extract expense data from the PDF',
      });
    }

    return parsed;
  }
}
