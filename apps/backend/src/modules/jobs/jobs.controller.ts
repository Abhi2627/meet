import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Res } from '@nestjs/common';
import type { Response } from 'express';
import { JobsService } from './jobs.service';
import { AuditService } from './audit.service';
import { RecruitersService } from './recruiters.service';

@Controller('jobs')
export class JobsController {
  constructor(
    private readonly jobs: JobsService,
    private readonly audit: AuditService,
    private readonly recruiters: RecruitersService,
  ) {}

  /** GET /api/jobs/:id/audit?key=<recruiterKey>&format=json|csv — compliance export */
  @Get(':id/audit')
  auditExport(
    @Param('id') id: string,
    @Query('key') key: string,
    @Query('format') format: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    // build() runs first, so a bad key throws Forbidden and Nest formats it
    // normally (passthrough keeps the exception filter in the loop).
    const data = this.audit.build(id, key ?? '');
    if (format === 'csv') {
      res.header('Content-Type', 'text/csv');
      res.header('Content-Disposition', `attachment; filename="audit-${id}.csv"`);
      return this.audit.toCsv(data);
    }
    return data;
  }

  /**
   * POST /api/jobs/resume-extract — extract text from an uploaded resume
   * (PDF or plain text). The file is processed in memory and NOT stored;
   * only the extracted text is submitted with the application, and it stays
   * inside the platform (privacy wall).
   */
  @Post('resume-extract')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  async resumeExtract(@UploadedFile() file?: { buffer: Buffer; mimetype: string; originalname: string }) {
    if (!file?.buffer) throw new BadRequestException('file is required');
    const name = (file.originalname ?? '').toLowerCase();
    if (file.mimetype === 'application/pdf' || name.endsWith('.pdf')) {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const pdfParse = require('pdf-parse') as (b: Buffer) => Promise<{ text: string }>;
      try {
        const parsed = await pdfParse(file.buffer);
        return { resumeText: (parsed.text ?? '').slice(0, 50_000) };
      } catch {
        throw new BadRequestException('could not read this PDF — paste the text instead');
      }
    }
    return { resumeText: file.buffer.toString('utf-8').slice(0, 50_000) };
  }

  /** POST /api/jobs — recruiter creates a job (optionally with an auto-generated OA) */
  @Post()
  async create(
    @Body() body: { roleTitle?: string; jd?: string; withAssessment?: boolean; accountKey?: string },
  ) {
    if (!body?.roleTitle?.trim()) throw new BadRequestException('roleTitle is required');
    // Resolve optional account before creating the job so an invalid key fails fast
    const recruiterId = body.accountKey ? this.recruiters.resolve(body.accountKey).id : undefined;
    const created = await this.jobs.create({
      roleTitle: body.roleTitle,
      jd: body.jd,
      withAssessment: body.withAssessment ?? true,
      recruiterId,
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
      resumeText?: string;
    },
  ) {
    return this.jobs.apply(id, body?.key ?? '', {
      name: body?.name ?? '',
      email: body?.email ?? '',
      links: body?.links ?? [],
      consent: body?.consent === true,
      resumeText: body?.resumeText,
    });
  }

  /** GET /api/jobs/applications/:appId/status?key=<statusKey> — candidate view */
  @Get('applications/:appId/status')
  status(@Param('appId') appId: string, @Query('key') key?: string) {
    return this.jobs.status(appId, key ?? '');
  }

  /** GET /api/jobs/applications/:appId/notifications?key=<statusKey> — candidate feed */
  @Get('applications/:appId/notifications')
  notifications(@Param('appId') appId: string, @Query('key') key?: string) {
    return this.jobs.notificationFeed(appId, key ?? '');
  }

  /** GET /api/jobs/applications/:appId/data?key=<statusKey> — what PII is held */
  @Get('applications/:appId/data')
  dataSummary(@Param('appId') appId: string, @Query('key') key?: string) {
    return this.jobs.dataSummary(appId, key ?? '');
  }

  /** POST /api/jobs/applications/:appId/erase — right to erasure (status-key gated) */
  @Post('applications/:appId/erase')
  erase(@Param('appId') appId: string, @Body() body: { key?: string }) {
    return this.jobs.eraseData(appId, body?.key ?? '');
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

  /** POST /api/jobs/:id/applications/:appId/human-round — schedule fairness-monitored human interview */
  @Post(':id/applications/:appId/human-round')
  humanRound(
    @Param('id') id: string,
    @Param('appId') appId: string,
    @Body() body: { recruiterKey?: string },
  ) {
    return this.jobs.scheduleHumanRound(id, body?.recruiterKey ?? '', appId);
  }

  /** POST /api/jobs/:id/applications/:appId/human-round/report — fairness report (both sides) */
  @Post(':id/applications/:appId/human-round/report')
  fairness(
    @Param('id') id: string,
    @Param('appId') appId: string,
    @Body() body: { recruiterKey?: string },
  ) {
    return this.jobs.fairnessReport(id, body?.recruiterKey ?? '', appId);
  }
}
