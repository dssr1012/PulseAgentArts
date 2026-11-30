import { IsString, IsOptional, IsIn, IsBoolean, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateFundingSourceDto {
  @ApiProperty({ example: 'Donnie' })
  @IsString()
  @MaxLength(200)
  name: string;

  @ApiPropertyOptional({ enum: ['person', 'account', 'other'], default: 'person' })
  @IsOptional()
  @IsIn(['person', 'account', 'other'])
  kind?: string;
}

export class UpdateFundingSourceDto {
  @ApiPropertyOptional({ example: 'Donnie' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional({ enum: ['person', 'account', 'other'] })
  @IsOptional()
  @IsIn(['person', 'account', 'other'])
  kind?: string;

  @ApiPropertyOptional({ description: 'Archived sources stay queryable but hidden by default' })
  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;
}
