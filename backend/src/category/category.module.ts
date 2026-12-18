import { Module } from '@nestjs/common';
import { CategoryController } from './category.controller';
import { CategoryService } from './category.service';
import { CategorySuggestionService } from './category-suggestion.service';

@Module({
  controllers: [CategoryController],
  providers: [CategoryService, CategorySuggestionService],
  exports: [CategoryService, CategorySuggestionService],
})
export class CategoryModule {}