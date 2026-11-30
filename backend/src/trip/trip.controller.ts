import { Controller, Get, Post, Patch, Delete, Param, Body, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { TripService } from './trip.service';
import { CreateTripDto, UpdateTripDto } from './dto/trip.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CircleMembershipGuard } from '../auth/guards/circle-membership.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('Trips')
@Controller('trips')
@UseGuards(JwtAuthGuard, CircleMembershipGuard)
@ApiBearerAuth()
export class TripController {
  constructor(private readonly tripService: TripService) {}

  @Get()
  @ApiOperation({ summary: 'List trips ordered by year (backlog last)' })
  async listTrips(@CurrentUser('circleId') circleId: string) {
    return this.tripService.listTrips(circleId);
  }

  @Post()
  @ApiOperation({ summary: 'Create a trip wishlist entry' })
  async createTrip(@CurrentUser('circleId') circleId: string, @Body() dto: CreateTripDto) {
    return this.tripService.createTrip(circleId, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a trip (undefined keeps, null clears year/cost/notes)' })
  async updateTrip(
    @Param('id') tripId: string,
    @CurrentUser('circleId') circleId: string,
    @Body() dto: UpdateTripDto,
  ) {
    return this.tripService.updateTrip(circleId, tripId, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a trip' })
  async deleteTrip(@Param('id') tripId: string, @CurrentUser('circleId') circleId: string) {
    return this.tripService.deleteTrip(circleId, tripId);
  }
}
