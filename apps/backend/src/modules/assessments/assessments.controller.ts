import { BadRequestException, Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { AssessmentsService } from './assessments.service';

@Controller('assessments')
export class AssessmentsController {
  constructor(private readonly assessments: AssessmentsService) {}

  /** POST /api/assessments — recruiter creates an assessment */
  @Post()
  async create(
    @Body()
    body: {
      roleTitle?: string;
      jobDescription?: string;
      durationMinutes?: number;
      questions?: any[];
    },
  ) {
    if (!body?.roleTitle?.trim()) throw new BadRequestException('roleTitle is required');
    const created = await this.assessments.create({
      roleTitle: body.roleTitle,
      jobDescription: body.jobDescription,
      durationMinutes: body.durationMinutes,
      questions: body.questions,
    });
    return {
      id: created.id,
      recruiterKey: created.recruiterKey,
      candidatePath: `/assessment/${created.id}?key=${created.candidateKey}`,
      resultsPath: `/assessments/${created.id}/results?key=${created.recruiterKey}`,
      questionCount: created.questionCount,
    };
  }

  /** GET /api/assessments/:id/meta?key=<candidateKey> */
  @Get(':id/meta')
  meta(@Param('id') id: string, @Query('key') key?: string) {
    return this.assessments.meta(id, key ?? '');
  }

  /** POST /api/assessments/:id/attempts — candidate starts (seeded question order) */
  @Post(':id/attempts')
  start(@Param('id') id: string, @Body() body: { key?: string; name?: string }) {
    return this.assessments.startAttempt(id, body?.key ?? '', body?.name ?? '');
  }

  /** POST /api/assessments/attempts/:attemptId/run — candidate test run for a code question */
  @Post('attempts/:attemptId/run')
  runCode(
    @Param('attemptId') attemptId: string,
    @Body() body: { attemptKey?: string; questionId?: string; code?: string },
  ) {
    if (!body?.questionId) throw new BadRequestException('questionId required');
    return this.assessments.runCode(
      attemptId,
      body?.attemptKey ?? '',
      body.questionId,
      body?.code ?? '',
    );
  }

  /** POST /api/assessments/attempts/:attemptId/submit */
  @Post('attempts/:attemptId/submit')
  submit(
    @Param('attemptId') attemptId: string,
    @Body()
    body: {
      attemptKey?: string;
      answers?: Record<string, string | number>;
      events?: Array<{ type: string; at?: string }>;
      typingStats?: Array<{ questionId: string; totalChars: number; burstChars: number }>;
    },
  ) {
    return this.assessments.submit(
      attemptId,
      body?.attemptKey ?? '',
      body?.answers ?? {},
      body?.events ?? [],
      body?.typingStats,
    );
  }

  /** GET /api/assessments/:id/results?key=<recruiterKey> — ranked, host-only */
  @Get(':id/results')
  results(@Param('id') id: string, @Query('key') key?: string) {
    return this.assessments.results(id, key ?? '');
  }
}
