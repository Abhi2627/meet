import { BadRequestException, Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { InterviewsService } from './interviews.service';

@Controller('interviews')
export class InterviewsController {
  constructor(private readonly interviews: InterviewsService) {}

  /** POST /api/interviews — recruiter creates an interview */
  @Post()
  async create(
    @Body()
    body: {
      roleTitle?: string;
      jobDescription?: string;
      rubric?: string[];
      questions?: string[];
    },
  ) {
    if (!body?.roleTitle?.trim()) throw new BadRequestException('roleTitle is required');
    const created = await this.interviews.create({
      roleTitle: body.roleTitle,
      jobDescription: body.jobDescription,
      rubric: body.rubric,
      questions: body.questions,
    });
    return {
      id: created.id,
      recruiterKey: created.recruiterKey,
      candidatePath: `/interview/${created.id}?key=${created.candidateKey}`,
      reportPath: `/interviews/${created.id}/report?key=${created.recruiterKey}`,
      questions: created.questions,
    };
  }

  /** GET /api/interviews/:id/meta?key=<candidateKey> — candidate-facing metadata */
  @Get(':id/meta')
  meta(@Param('id') id: string, @Query('key') key?: string) {
    return this.interviews.meta(id, key ?? '');
  }

  /** GET /api/interviews/:id/report?key=<recruiterKey> — full recruiter report */
  @Get(':id/report')
  report(@Param('id') id: string, @Query('key') key?: string) {
    return this.interviews.report(id, key ?? '');
  }

  /** GET /api/interviews/:id/feedback?key=<candidateKey> — candidate outcome */
  @Get(':id/feedback')
  feedback(@Param('id') id: string, @Query('key') key?: string) {
    return this.interviews.feedback(id, key ?? '');
  }
}
