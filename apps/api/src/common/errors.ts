import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import { QueryFailedError } from 'typeorm';

/** Business rule violation with machine-readable code + details. */
export class BusinessRuleError extends UnprocessableEntityException {
  constructor(code: string, message: string, details?: unknown) {
    super({ code, message, details });
  }
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse();
    const req = ctx.getRequest();
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let body: { code: string; message: string; details?: unknown } = { code: 'internal_error', message: 'Internal server error' };

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const r = exception.getResponse() as any;
      if (typeof r === 'string') body = { code: codeFor(status), message: r };
      else
        body = {
          code: r.code ?? codeFor(status),
          message: Array.isArray(r.message) ? 'Validation failed' : r.message ?? exception.message,
          details: r.details ?? (Array.isArray(r.message) ? r.message : undefined),
        };
    } else if (exception instanceof QueryFailedError) {
      const pg = (exception as any).driverError ?? {};
      if (pg.code === '23505') {
        status = HttpStatus.CONFLICT;
        body = { code: 'conflict', message: 'A record with these unique values already exists', details: { constraint: pg.constraint } };
      } else if (pg.code === '23503') {
        status = HttpStatus.UNPROCESSABLE_ENTITY;
        body = { code: 'invalid_reference', message: 'Referenced record does not exist', details: { constraint: pg.constraint } };
      } else if (pg.code === '22P02') {
        status = HttpStatus.BAD_REQUEST;
        body = { code: 'invalid_input', message: 'Invalid identifier or value' };
      }
    }
    if (status >= 500) this.logger.error({ msg: 'unhandled', requestId: req.requestId, err: (exception as Error)?.stack });
    res.status(status).json({ error: body, requestId: req.requestId });
  }
}

function codeFor(status: number) {
  return (
    ({ 400: 'bad_request', 401: 'unauthorized', 403: 'forbidden', 404: 'not_found', 409: 'conflict', 422: 'unprocessable', 429: 'rate_limited' } as Record<number, string>)[status] ??
    'error'
  );
}
