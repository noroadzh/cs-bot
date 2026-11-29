/**
 * BillingOpsController — 平台 admin 订单人工兜底（inspect + transition）
 *
 * Basic Auth + IP whitelist（AdminGuard）+ admin 角色（RolesGuard）。
 * 写操作要求 body.reason 或 x-operator-reason（PlatformReasonGuard）。
 */
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AdminGuard } from '../admin/admin.guard.js';
import { ADMIN_USER_KEY, type AdminUserContext } from '../admin/admin-roles.js';
import { Roles } from '../admin/roles.decorator.js';
import { RolesGuard } from '../admin/roles.guard.js';
import {
  BillingService,
  type OperatorOrderStatus,
} from './billing.service.js';
import { PlatformEnabledGuard, PlatformReasonGuard } from './platform.controller.js';

@Controller('platform/billing/orders')
@ApiBearerAuth()
@ApiTags('platform-billing-ops')
@UseGuards(PlatformEnabledGuard, AdminGuard, RolesGuard, PlatformReasonGuard)
@Roles('admin')
export class BillingOpsController {
  constructor(private readonly billing: BillingService) {}

  private actor(req: Request): string {
    const user = (req as Request & { [ADMIN_USER_KEY]?: AdminUserContext })[ADMIN_USER_KEY];
    if (user?.username) return user.username;
    return 'admin';
  }

  @Get(':id')
  @ApiOperation({ summary: '查看自助计费订单（运营兜底）' })
  async getOrder(@Param('id') id: string) {
    return (await this.billing.getOrder(id)) ?? { errCode: 'ORDER_NOT_FOUND' };
  }

  @Post(':id/transition')
  @ApiOperation({
    summary: '人工处置订单状态（manual_review | failed | paid | refunded）',
  })
  async transition(
    @Param('id') id: string,
    @Body() body: { status?: string; reason?: string },
    @Req() req: Request,
  ) {
    const status = body.status as OperatorOrderStatus | undefined;
    if (!status) {
      throw new BadRequestException({
        errCode: 'ORDER_STATUS_INVALID',
        detail: 'status is required',
      });
    }
    const header = req.headers?.['x-operator-reason'];
    const headerReason = Array.isArray(header) ? header[0] : header;
    const reason =
      typeof body.reason === 'string' && body.reason.trim() !== ''
        ? body.reason
        : typeof headerReason === 'string'
          ? headerReason
          : '';
    return this.billing.operatorTransition(id, {
      status,
      reason,
      actor: this.actor(req),
    });
  }
}
