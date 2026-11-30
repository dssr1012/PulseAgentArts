import { IsString, IsNumber, IsOptional, IsIn, IsInt, Min, Max, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateTripDto {
  @ApiProperty({ example: 'Disney' })
  @IsString()
  @MaxLength(200)
  destination: string;

  @ApiPropertyOptional({ example: 2026, description: 'Target year (null = someday backlog)' })
  @IsOptional()
  @IsInt()
  @Min(2020)
  @Max(2100)
  targetYear?: number | null;

  @ApiPropertyOptional({ example: 20000000, description: 'Estimated cost (null = not estimated)' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  estimatedCost?: number | null;

  @ApiPropertyOptional({ enum: ['wishlist', 'planned', 'done'], default: 'wishlist' })
  @IsOptional()
  @IsIn(['wishlist', 'planned', 'done'])
  status?: string;

  @ApiPropertyOptional({ example: 'Viaje en familia' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @ApiPropertyOptional({ description: 'Manual ordering within a year/backlog' })
  @IsOptional()
  @IsInt()
  sortOrder?: number | null;
}

export class UpdateTripDto {
  @ApiPropertyOptional({ example: 'Disney' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  destination?: string;

  @ApiPropertyOptional({ description: 'Target year (null clears → backlog)' })
  @IsOptional()
  @IsInt()
  @Min(2020)
  @Max(2100)
  targetYear?: number | null;

  @ApiPropertyOptional({ description: 'Estimated cost (null clears)' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  estimatedCost?: number | null;

  @ApiPropertyOptional({ enum: ['wishlist', 'planned', 'done'] })
  @IsOptional()
  @IsIn(['wishlist', 'planned', 'done'])
  status?: string;

  @ApiPropertyOptional({ description: 'Notes (null clears)' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @ApiPropertyOptional({ description: 'Manual ordering (null clears)' })
  @IsOptional()
  @IsInt()
  sortOrder?: number | null;
}
