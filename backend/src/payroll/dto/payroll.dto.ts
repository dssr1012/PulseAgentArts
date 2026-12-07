import {
  IsString,
  IsNumber,
  IsOptional,
  IsBoolean,
  IsDateString,
  MaxLength,
  Min,
  Max,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateEmployeeDto {
  @ApiProperty({ example: 'Analía' })
  @IsString()
  @MaxLength(200)
  name: string;

  @ApiProperty({ example: 4380, description: 'Hourly rate in base currency' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  hourlyRate: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @ApiPropertyOptional({ description: 'Destination CBU/CVU for bank transfers' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  cbu?: string | null;

  @ApiPropertyOptional({ description: 'Destination alias for bank transfers' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  alias?: string | null;
}

export class UpdateEmployeeDto {
  @ApiPropertyOptional({ example: 'Analía' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional({ example: 4380 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  hourlyRate?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ description: 'Notes (null clears)' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @ApiPropertyOptional({ description: 'Destination CBU/CVU (null clears)' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  cbu?: string | null;

  @ApiPropertyOptional({ description: 'Destination alias (null clears)' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  alias?: string | null;
}

export class CreateWorkLogDto {
  @ApiProperty({ description: 'Employee id' })
  @IsString()
  employeeId: string;

  @ApiProperty({ example: '2026-02-03' })
  @IsDateString()
  date: string;

  @ApiProperty({ example: 5, description: 'Hours worked (0-24)' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(24)
  hours: number;

  @ApiPropertyOptional({ example: 'Feriado' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string | null;
}

export class UpdateWorkLogDto {
  @ApiPropertyOptional({ example: '2026-02-03' })
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiPropertyOptional({ example: 5 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(24)
  hours?: number;

  @ApiPropertyOptional({ description: 'Note (null clears)' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string | null;
}

export class CreatePaymentDto {
  @ApiProperty({ description: 'Employee id' })
  @IsString()
  employeeId: string;

  @ApiProperty({ example: '2026-02-05' })
  @IsDateString()
  date: string;

  @ApiProperty({ example: 21900 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount: number;

  @ApiPropertyOptional({ description: 'Funding source that paid (bank account or person)' })
  @IsOptional()
  @IsString()
  fundingSourceId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

export class UpdatePaymentDto {
  @ApiPropertyOptional({ example: '2026-02-05' })
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiPropertyOptional({ example: 21900 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount?: number;

  @ApiPropertyOptional({ description: 'Funding source that paid (null clears)' })
  @IsOptional()
  @IsString()
  fundingSourceId?: string | null;

  @ApiPropertyOptional({ description: 'Note (null clears)' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;
}
