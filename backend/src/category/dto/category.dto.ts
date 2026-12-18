import { IsString, MaxLength, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateCategoryDto {
  @ApiProperty({ example: 'Entretenimiento' })
  @IsString()
  @MaxLength(50)
  name: string;

  @ApiPropertyOptional({ example: '🎮' })
  @IsOptional()
  @IsString()
  icon?: string;
}

export class SuggestCategoryQueryDto {
  @ApiPropertyOptional({ example: 'MERPAGO*EBANXSA' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ example: 'Uber' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  merchantName?: string;
}

export class CategoryResponseDto {
  id: string;
  name: string;
  icon: string | null;
  isDefault: boolean;
  createdAt: string;
}