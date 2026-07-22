import { BadRequestException, Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { JobsService } from './jobs.service';

@Controller('jobs')
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  /** POST /api/jobs — recruiter creates a job (optionally with an auto-generated OA) */
  @Post()
  async create(@Body() body: { roleTitle?: string; jd?: string; withAssessment?: boolean }) {
    if (!body?.roleTitle?.trim()) throw new BadRequestException('roleTitle is required');
    const created = await this.jobs.create({
      roleTitle: body.roleTitle,
      jd: body.jd,
      withAssessment: body.withAssessment ?? true,
    });
    return {
      id: created.id,
      recruiterKey: created.recruiterKey,
      applyPath: `/apply/${created.id}?key=${created.applyKey}`,
      dashboardPath: `/jobs/${created.id}/dashboard?key=${created.recruiterKey}`,
    };
  }

  /** GET /api/jobs/:id/meta?key=<applyKey> */
  @Get(':id/meta')
  meta(@Param('id') id: string, @Query('key') key?: string) {
    return this.jobs.meta(id, key ?? '');
  }

  /** POST /api/jobs/:id/apply — candidate applies with links + explicit consent */
  @Post(':id/apply')
  apply(
    @Param('id') id: string,
    @Body()
    body: {
      key?: string;
      name?: string;
      email?: string;
      links?: Array<{ url: string }>;
      consent?: boolean;
    },
  ) {
    return this.jobs.apply(id, body?.key ?? '', {
      name: body?.name ?? '',
      email: body?.email ?? '',
      links: body?.links ?? [],
      consent: body?.consent === true,
    });
  }

  /** GET /api/jobs/applications/:appId/status?key=<statusKey> — candidate view */
  @Get('applications/:appId/status')
  status(@Param('appId') appId: string, @Query('key') key?: string) {
    return this.jobs.status(appId, key ?? '');
  }

  /** GET /api/jobs/:id/dashboard?key=<recruiterKey> — ranked applications */
  @Get(':id/dashboard')
  dashboard(@Param('id') id: string, @Query('key') key?: string) {
    return this.jobs.dashboard(id, key ?? '');
  }

  /** POST /api/jobs/:id/applications/:appId/action — recruiter funnel actions */
  @Post(':id/applications/:appId/action')
  action(
    @Param('id') id: string,
    @Param('appId') appId: string,
    @Body() body: { recruiterKey?: string; action?: string; reason?: string },
  ) {
    const allowed = ['invite_oa', 'invite_interview', 'reject', 'advance'];
    if (!body?.action || !allowed.includes(body.action)) {
      throw new BadRequestException(`action must be one of ${allowed.join(', ')}`);
    }
    return this.jobs.action(
      id,
      body?.recruiterKey ?? '',
      appId,
      body.action as 'invite_oa' | 'invite_interview' | 'reject' | 'advance',
      body?.reason,
    );
  }
}
