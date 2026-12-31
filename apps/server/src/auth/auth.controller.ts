import { Body, ConflictException, Controller, Headers, Post, UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';
import type { FinanceSubmission } from './finance';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('queue')
  queue(@Headers('x-experiment-token') token: string, @Body() body: {id:string;action:string}) {
    if (!body.id || typeof body.id!=='string' || !token) throw new UnauthorizedException();
    return this.authService.wait(body.id,token,body.action);
  }

  @Post('login')
  login(@Body() body: { phone: string; identity?: FinanceSubmission; admissionVersion?: number;meeting13Client?:boolean },
    @Headers('origin') origin?: string) {
    // A browser that loaded the previous page cannot renew the new waiting-room lease.
    if (origin && body.admissionVersion !== 1)
      throw new ConflictException('实验页面已更新，请刷新本页后重新登录。');
    return this.authService.login(typeof body.phone === 'string' ? body.phone.trim() : '', body.identity,!origin||body.meeting13Client===true);
  }
}
