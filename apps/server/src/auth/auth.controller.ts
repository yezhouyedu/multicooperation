import { Body, Controller, Post } from '@nestjs/common';
import { AuthService } from './auth.service';
import type { FinanceSubmission } from './finance';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  login(@Body() body: { phone: string; identity?: FinanceSubmission }) {
    return this.authService.login(typeof body.phone === 'string' ? body.phone.trim() : '', body.identity);
  }
}
