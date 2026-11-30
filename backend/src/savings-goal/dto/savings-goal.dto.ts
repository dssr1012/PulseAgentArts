import { IsString, IsNumber, IsOptional, IsBoolean, IsDateString, Min, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateSavingsGoalDto {
  @ApiProperty({ example: 'Viaje a Colombia' })
  @IsString()
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional({ example: 5000000, description: 'Target amount (null = no target)' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  targetAmount?: number | null;

  @ApiPropertyOptional({ example: '2026-12-31', description: 'Target date (null = open-ended)' })
  @IsOptional()
  @IsDateString()
  targetDate?: string | null;
}

export class UpdateSavingsGoalDto {
  @ApiPropertyOptional({ example: 'Viaje a Colombia' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: 'Target amount (null clears)' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  targetAmount?: number | null;

  @ApiPropertyOptional({ description: 'Target date (null clears)' })
  @IsOptional()
  @IsDateString()
  targetDate?: string | null;

  @ApiPropertyOptional({ description: 'Archive/unarchive the goal' })
  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;
}

export class CreateSavingsGoalMovementDto {
  @ApiProperty({ example: '2026-03-05' })
  @IsDateString()
  date: string;

  @ApiProperty({ example: 100000, description: 'Signed: positive = deposit, negative = withdrawal' })
  @IsNumber({ maxDecimalPlaces: 2 })
  amount: number;

  @ApiPropertyOptional({ example: 'Aporte mensual' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  description?: string;
}
