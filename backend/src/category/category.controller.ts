import { Controller, Get, Post, Delete, Param, Body, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { CategoryService } from './category.service';
import { CategorySuggestionService } from './category-suggestion.service';
import { CreateCategoryDto, SuggestCategoryQueryDto } from './dto/category.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CircleMembershipGuard } from '../auth/guards/circle-membership.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('Categories')
@Controller('categories')
@UseGuards(JwtAuthGuard, CircleMembershipGuard)
@ApiBearerAuth()
export class CategoryController {
  constructor(
    private readonly categoryService: CategoryService,
    private readonly categorySuggestionService: CategorySuggestionService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List all categories for your circle' })
  async listCategories(@CurrentUser('circleId') circleId: string) {
    return this.categoryService.listCategories(circleId);
  }

  @Get('suggest')
  @ApiOperation({ summary: 'Suggest a category from learned rules and past labels' })
  async suggestCategory(
    @Query() query: SuggestCategoryQueryDto,
    @CurrentUser('circleId') circleId: string,
  ) {
    const suggestion = await this.categorySuggestionService.suggestCategory(
      circleId,
      query,
    );
    return {
      categoryId: suggestion?.categoryId ?? null,
      source: suggestion?.source ?? null,
    };
  }

  @Post()
  @ApiOperation({ summary: 'Create a custom category' })
  async createCategory(
    @Body() dto: CreateCategoryDto,
    @CurrentUser('circleId') circleId: string,
  ) {
    return this.categoryService.createCategory(circleId, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a custom category' })
  async deleteCategory(
    @Param('id') categoryId: string,
    @CurrentUser('circleId') circleId: string,
  ) {
    return this.categoryService.deleteCategory(categoryId, circleId);
  }
}

