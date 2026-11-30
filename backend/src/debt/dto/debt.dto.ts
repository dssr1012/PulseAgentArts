import { IsNumber, IsBoolean, IsOptional, Min } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateDebtDto {
  @ApiPropertyOptional({ example: 67810.5, description: 'Interest component within each installment (null to clear)' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  installmentInterest?: number | null;

  @ApiPropertyOptional({ example: true, description: 'Whether the plan accepts early/prepayment (null to clear)' })
  @IsOptional()
  @IsBoolean()
  canPrepay?: boolean | null;
}
