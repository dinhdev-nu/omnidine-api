import { Body, Controller, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { AppConfigService } from 'src/config/config.service';
import { Public } from 'src/infrastructure/http/decorators/public.decorator';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { ThrottleCustom } from 'src/infrastructure/throttling/throttle-custom.decorator';
import { AUTH_POLICY } from './auth.constants';
import { AuthService } from './auth.service';
import { toAuthSessionResponse } from './auth-response.mapper';
import type { AuthSessionResponse } from './auth-response.mapper';
import { CurrentActor } from './decorators/current-actor.decorator';
import { CookieOriginGuard } from './guards/cookie-origin.guard';
import type { AuthActor, AuthSessionResult } from './types/auth.types';
import { RegisterDto } from './dto/register.dto';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { EmailDto } from './dto/email.dto';
import { LoginDto } from './dto/login.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { VerifyResetDto } from './dto/verify-reset.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';

function emptyBody(body: unknown): void {
  if (
    typeof body !== 'object' ||
    body === null ||
    Array.isArray(body) ||
    Object.keys(body).length > 0
  ) {
    throw new ApiException(400, ERROR_CODES.VALIDATION, 'An empty JSON object is required.');
  }
}

@Controller('auths')
@UseGuards(NoQueryGuard)
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: AppConfigService,
  ) {}

  @Public()
  @ThrottleCustom('auth-send', { ttl: AUTH_POLICY.sendWindowMs, limit: AUTH_POLICY.sendIpLimit })
  @Post('register')
  @HttpCode(201)
  register(@Body() dto: RegisterDto): Promise<{ email: string; verification_required: true }> {
    return this.auth.register(dto);
  }

  @Public()
  @Post('verify-otp')
  @HttpCode(200)
  verify(@Body() dto: VerifyEmailDto): Promise<{ message: string }> {
    return this.auth.verifyEmail(dto);
  }

  @Public()
  @ThrottleCustom('auth-send', { ttl: AUTH_POLICY.sendWindowMs, limit: AUTH_POLICY.sendIpLimit })
  @Post('resend-otp')
  @HttpCode(202)
  resend(@Body() dto: EmailDto): Promise<{ message: string }> {
    return this.auth.resendVerification(dto);
  }

  @Public()
  @UseGuards(CookieOriginGuard)
  @ThrottleCustom('auth-login', {
    ttl: AUTH_POLICY.loginIpWindowMs,
    limit: AUTH_POLICY.loginIpLimit,
  })
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthSessionResponse> {
    return this.setSession(response, await this.auth.login(dto));
  }

  @Public()
  @UseGuards(CookieOriginGuard)
  @Post('refresh-token')
  @HttpCode(200)
  async refresh(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthSessionResponse> {
    emptyBody(body);
    return this.setSession(response, await this.auth.refresh(this.refreshCookie(request)));
  }

  @Public()
  @UseGuards(CookieOriginGuard)
  @Post('logout')
  @HttpCode(200)
  async logout(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ message: string }> {
    emptyBody(body);
    const result = await this.auth.logout(this.refreshCookie(request));
    response.clearCookie(this.config.jwt.cookieName, this.cookieOptions());
    return result;
  }

  @Post('change-password')
  @HttpCode(200)
  async change(
    @CurrentActor() actor: AuthActor,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ message: string }> {
    const result = await this.auth.changePassword(actor, dto);
    response.clearCookie(this.config.jwt.cookieName, this.cookieOptions());
    return result;
  }

  @Public()
  @ThrottleCustom('auth-send', { ttl: AUTH_POLICY.sendWindowMs, limit: AUTH_POLICY.sendIpLimit })
  @Post('forgot-password')
  @HttpCode(202)
  forgot(@Body() dto: EmailDto): Promise<{ reset_session_token: string; expires_in: number }> {
    return this.auth.forgotPassword(dto);
  }

  @Public()
  @Post('reset-password/verify-otp')
  @HttpCode(200)
  verifyReset(@Body() dto: VerifyResetDto): Promise<{ reset_grant: string; expires_in: number }> {
    return this.auth.verifyReset(dto);
  }

  @Public()
  @Post('reset-password')
  @HttpCode(200)
  async reset(
    @Body() dto: ResetPasswordDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ message: string }> {
    const result = await this.auth.resetPassword(dto);
    response.clearCookie(this.config.jwt.cookieName, this.cookieOptions());
    return result;
  }

  private refreshCookie(request: Request): string | undefined {
    const cookies: unknown = request.cookies;
    if (typeof cookies !== 'object' || cookies === null || !(this.config.jwt.cookieName in cookies))
      return undefined;
    const value: unknown = Reflect.get(cookies, this.config.jwt.cookieName);
    return typeof value === 'string' ? value : undefined;
  }
  private cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.config.jwt.cookieSecure,
      sameSite: this.config.jwt.cookieSameSite,
      path: this.config.jwt.publicAuthPrefix,
    };
  }
  private setSession(response: Response, session: AuthSessionResult): AuthSessionResponse {
    response.cookie(this.config.jwt.cookieName, session.refreshToken, {
      ...this.cookieOptions(),
      maxAge: Math.max(0, session.expiresAt.getTime() - Date.now()),
    });
    return toAuthSessionResponse(session);
  }
}
