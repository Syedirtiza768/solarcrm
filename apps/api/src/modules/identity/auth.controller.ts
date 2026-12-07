import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsEmail, IsString, Length, MinLength } from 'class-validator';
import type { Request, Response } from 'express';
import { AppConfig, CONFIG } from '@/config';
import { Public, SkipCsrf } from '@/common/decorators';
import { Ctx, RequestContext } from '@/common/request-context';
import { AuthService } from './auth.service';
import { ACCESS_COOKIE, CSRF_COOKIE, REFRESH_COOKIE } from './guards';

class LoginDto {
  @IsEmail() email: string;
  @IsString() @MinLength(1) password: string;
}
class MfaDto {
  @IsString() mfaToken: string;
  @IsString() @Length(6, 6) code: string;
}
class CodeDto {
  @IsString() @Length(6, 6) code: string;
}
class PasswordDto {
  @IsString() password: string;
}
class ChangePasswordDto {
  @IsString() currentPassword: string;
  @IsString() @MinLength(12) newPassword: string;
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, @Inject(CONFIG) private readonly cfg: AppConfig) {}

  private setCookies(res: Response, s: { access: string; refresh: string; csrf: string }) {
    const base = { secure: this.cfg.isProd, sameSite: 'lax' as const, path: '/' };
    res.cookie(ACCESS_COOKIE, s.access, { ...base, httpOnly: true, maxAge: this.cfg.accessTtl * 1000 });
    res.cookie(REFRESH_COOKIE, s.refresh, { ...base, httpOnly: true, path: '/api/v1/auth', maxAge: this.cfg.refreshTtlDays * 86400_000 });
    // readable by JS so the client can echo it in X-CSRF-Token (double-submit)
    res.cookie(CSRF_COOKIE, s.csrf, { ...base, httpOnly: false, maxAge: this.cfg.refreshTtlDays * 86400_000 });
  }

  private meta(req: Request) {
    return { ip: req.ip, userAgent: req.headers['user-agent'] };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.login(dto.email, dto.password, this.meta(req));
    if (r.mfaRequired) return { mfaRequired: true, mfaToken: r.mfaToken };
    this.setCookies(res, r);
    return { mfaRequired: false };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('mfa')
  @HttpCode(200)
  async mfa(@Body() dto: MfaDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.completeMfa(dto.mfaToken, dto.code, this.meta(req));
    this.setCookies(res, r);
    return { ok: true };
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.refresh(req.cookies?.[REFRESH_COOKIE] ?? '', this.meta(req));
    this.setCookies(res, r);
    return { ok: true };
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(ACCESS_COOKIE, { path: '/' });
    res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
    res.clearCookie(CSRF_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Get('me')
  me(@Ctx() ctx: RequestContext) {
    return this.auth.me(ctx);
  }

  @Post('password')
  @HttpCode(200)
  async changePassword(@Ctx() ctx: RequestContext, @Body() dto: ChangePasswordDto) {
    await this.auth.changePassword(ctx, dto.currentPassword, dto.newPassword);
    return { ok: true };
  }

  @Post('mfa/setup')
  @SkipCsrf()
  mfaSetup(@Ctx() ctx: RequestContext) {
    return this.auth.beginMfaSetup(ctx);
  }

  @Post('mfa/confirm')
  @HttpCode(200)
  async mfaConfirm(@Ctx() ctx: RequestContext, @Body() dto: CodeDto) {
    await this.auth.confirmMfa(ctx, dto.code);
    return { ok: true };
  }

  @Post('mfa/disable')
  @HttpCode(200)
  async mfaDisable(@Ctx() ctx: RequestContext, @Body() dto: PasswordDto) {
    await this.auth.disableMfa(ctx, dto.password);
    return { ok: true };
  }
}
