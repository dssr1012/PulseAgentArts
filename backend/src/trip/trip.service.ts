import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { CreateTripDto, UpdateTripDto } from './dto/trip.dto';

@Injectable()
export class TripService {
  constructor(private prisma: PrismaService) {}

  async listTrips(circleId: string) {
    const trips = await this.prisma.trip.findMany({
      where: { groupId: circleId },
      orderBy: [
        { targetYear: { sort: 'asc', nulls: 'last' } },
        { status: 'asc' },
        { sortOrder: { sort: 'asc', nulls: 'last' } },
        { destination: 'asc' },
      ],
    });

    return {
      trips: trips.map((t) => ({
        id: t.id,
        destination: t.destination,
        targetYear: t.targetYear,
        estimatedCost: t.estimatedCost != null ? Number(t.estimatedCost) : null,
        status: t.status,
        notes: t.notes,
        sortOrder: t.sortOrder,
        createdAt: t.createdAt,
      })),
    };
  }

  async createTrip(circleId: string, dto: CreateTripDto) {
    return this.prisma.trip.create({
      data: {
        groupId: circleId,
        destination: dto.destination,
        targetYear: dto.targetYear ?? null,
        estimatedCost: dto.estimatedCost ?? null,
        status: dto.status ?? 'wishlist',
        notes: dto.notes ?? null,
        sortOrder: dto.sortOrder ?? null,
      },
    });
  }

  async updateTrip(circleId: string, tripId: string, dto: UpdateTripDto) {
    const trip = await this.prisma.trip.findUnique({ where: { id: tripId } });
    if (!trip || trip.groupId !== circleId) {
      throw new NotFoundException({
        errorCode: 'TRIP_NOT_FOUND',
        message: 'Trip not found',
      });
    }

    const data: {
      destination?: string;
      targetYear?: number | null;
      estimatedCost?: number | null;
      status?: string;
      notes?: string | null;
      sortOrder?: number | null;
    } = {};
    if (dto.destination !== undefined) data.destination = dto.destination;
    if (dto.targetYear !== undefined) data.targetYear = dto.targetYear;
    if (dto.estimatedCost !== undefined) data.estimatedCost = dto.estimatedCost;
    if (dto.status !== undefined) data.status = dto.status;
    if (dto.notes !== undefined) data.notes = dto.notes;
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;

    return this.prisma.trip.update({ where: { id: tripId }, data });
  }

  async deleteTrip(circleId: string, tripId: string) {
    const trip = await this.prisma.trip.findUnique({ where: { id: tripId } });
    if (!trip || trip.groupId !== circleId) {
      throw new NotFoundException({
        errorCode: 'TRIP_NOT_FOUND',
        message: 'Trip not found',
      });
    }
    await this.prisma.trip.delete({ where: { id: tripId } });
    return { success: true };
  }
}
