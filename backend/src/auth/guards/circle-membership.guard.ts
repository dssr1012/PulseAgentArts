import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { Request } from 'express';

/**
 * Guard that validates the user's circle membership in the database.
 * Resolves the active circle from the X-Circle-Id header, else the JWT circleId.
 * The resolved circle MUST be one of the user's current memberships; otherwise
 * access is denied (no silent fallback to an arbitrary membership — PENTEST L-2).
 * Sets circleId/role/circles on request.user.
 */
@Injectable()
export class CircleMembershipGuard implements CanActivate {
  constructor(private prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const user = request.user as any;

    if (!user?.id) {
      throw new ForbiddenException({
        errorCode: 'CIRCLE_PERMISSION_DENIED',
        message: 'You do not have permission to perform this action',
      });
    }

    // Active circle: X-Circle-Id header > JWT circleId (must resolve to a real membership)
    const headerCircleId = request.headers['x-circle-id'] as string | undefined;
    const targetCircleId = headerCircleId || user.circleId || null;

    // Fetch all memberships for the user
    const memberships = await this.prisma.familyGroupMember.findMany({
      where: { userId: user.id },
    });

    if (memberships.length === 0) {
      throw new ForbiddenException({
        errorCode: 'CIRCLE_NOT_FOUND',
        message: 'You are not a member of any Family Circle',
      });
    }

    // If a specific circle was requested, verify membership
    let activeMembership;
    if (targetCircleId) {
      activeMembership = memberships.find((m) => m.groupId === targetCircleId);
    }
    if (!activeMembership) {
      throw new ForbiddenException({
        errorCode: 'CIRCLE_NOT_FOUND',
        message: 'You are not a member of any Family Circle',
      });
    }

    // Update request.user with fresh membership data from DB
    request.user = {
      ...user,
      circleId: activeMembership.groupId,
      role: activeMembership.role,
      circles: memberships.map((m) => ({ id: m.groupId, role: m.role })),
    };

    return true;
  }
}
