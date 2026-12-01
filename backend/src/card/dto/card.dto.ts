import { IsString, IsIn, Matches, MaxLength, IsOptional, IsNumber, IsInt, Min, Max } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateCardDto {
  @ApiProperty({ example: 'Santander' })
  @IsString()
  @MaxLength(100)
  bankName: string;

  @ApiProperty({ enum: ['Visa', 'Mastercard', 'AmericanExpress'] })
  @IsIn(['Visa', 'Mastercard', 'AmericanExpress'])
  cardType: string;

  @ApiProperty({ enum: ['debit', 'credit'] })
  @IsIn(['debit', 'credit'])
  cardMode: string;

  @ApiProperty({ example: '1234' })
  @IsString()
  @Matches(/^\d{4}$/, { message: 'Must be exactly 4 digits' })
  last4Digits: string;

  @ApiPropertyOptional({ example: 'Daily purchases' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  tag?: string;

  @ApiPropertyOptional({ example: 500000 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999)
  creditLimit?: number | null;

  @ApiPropertyOptional({ example: 83.63 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1000)
  financingRate?: number | null;

  @ApiPropertyOptional({ example: 22 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  closingDay?: number | null;

  @ApiPropertyOptional({ example: 2 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  dueDay?: number | null;
}

export class UpdateCardDto {
  @ApiPropertyOptional({ example: 'Santander' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  bankName?: string;

  @ApiPropertyOptional({ enum: ['Visa', 'Mastercard', 'AmericanExpress'] })
  @IsOptional()
  @IsIn(['Visa', 'Mastercard', 'AmericanExpress'])
  cardType?: string;

  @ApiPropertyOptional({ enum: ['debit', 'credit'] })
  @IsOptional()
  @IsIn(['debit', 'credit'])
  cardMode?: string;

  @ApiPropertyOptional({ example: '1234' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}$/, { message: 'Must be exactly 4 digits' })
  last4Digits?: string;

  @ApiPropertyOptional({ example: 'Daily purchases' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  tag?: string;

  @ApiPropertyOptional({ example: 500000 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999)
  creditLimit?: number | null;

  @ApiPropertyOptional({ example: 83.63 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1000)
  financingRate?: number | null;

  @ApiPropertyOptional({ example: 22 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  closingDay?: number | null;

  @ApiPropertyOptional({ example: 2 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  dueDay?: number | null;
}

export class CardResponseDto {
  id: string;
  bankName: string;
  cardType: string;
  lastFourDigits: string;
  createdAt: string;
}