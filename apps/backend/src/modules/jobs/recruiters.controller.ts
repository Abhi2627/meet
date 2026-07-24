import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { RecruitersService } from './recruiters.service';

@Controller('recruiters')
export class RecruitersController {
  constructor(private readonly recruiters: RecruitersService) {}

  /** POST /api/recruiters — create a recruiter/org account */
  @Post()
  create(@Body() body: { orgName?: string }) {
    const acct = this.recruiters.create(body?.orgName ?? '');
    return { accountKey: acct.accountKey, consolePath: `/recruiter?key=${acct.accountKey}` };
  }

  /** GET /api/recruiters/console?key=<accountKey> — all jobs for the account */
  @Get('console')
  console(@Query('key') key?: string) {
    return this.recruiters.console(key ?? '');
  }
}
