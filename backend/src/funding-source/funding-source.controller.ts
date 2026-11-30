import { Controller, Get, Post, Patch, Delete, Param, Body, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { FundingSourceService } from './funding-source.service';
import { CreateFundingSourceDto, UpdateFundingSourceDto } from './dto/funding-source.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CircleMembershipGuard } from '../auth/guards/circle-membership.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('Funding Sources')
@Controller('funding-sources')
@UseGuards(JwtAuthGuard, CircleMembershipGuard)
@ApiBearerAuth()
export class FundingSourceController {
  constructor(private readonly fundingSourceService: FundingSourceService) {}

  @Get()
  @ApiOperation({ summary: 'List funding sources with year aggregates (planned income, payroll paid)' })
  async listSources(
    @Query('year') year: string,
    @CurrentUser('circleId') circleId: string,
  ) {
    const parsedYear = parseInt(year, 10);
    return this.fundingSourceService.listSources(
      circleId,
      Number.isFinite(parsedYear) ? parsedYear : new Date().getFullYear(),
    );
  }

  @Post()
  @ApiOperation({ summary: 'Create a funding source (person, account or other)' })
  async createSource(
    @CurrentUser('circleId') circleId: string,
    @Body() dto: CreateFundingSourceDto,
  ) {
    return this.fundingSourceService.createSource(circleId, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a funding source (undefined keeps)' })
  async updateSource(
    @Param('id') sourceId: string,
    @CurrentUser('circleId') circleId: string,
    @Body() dto: UpdateFundingSourceDto,
  ) {
    return this.fundingSourceService.updateSource(circleId, sourceId, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a funding source (untags budgets and payroll payments)' })
  async deleteSource(
    @Param('id') sourceId: string,
    @CurrentUser('circleId') circleId: string,
  ) {
    return this.fundingSourceService.deleteSource(circleId, sourceId);
  }
}
