import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { logger, getCorrelationContext } from '../logger/logger';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let errorCode = 'INTERNAL_ERROR';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'object') {
        message =
          (exceptionResponse as any).message || exception.message;
        errorCode =
          (exceptionResponse as any).errorCode || errorCode;
      } else {
        message = exceptionResponse as string;
      }

      if (status === HttpStatus.NOT_FOUND && errorCode === 'INTERNAL_ERROR') {
        message = 'Resource not found';
        errorCode = 'NOT_FOUND';
      }
      if (status === HttpStatus.BAD_REQUEST && errorCode === 'INTERNAL_ERROR') {
        errorCode = 'VALIDATION_ERROR';
      }
    } else {
      message = 'Internal server error';
      errorCode = 'INTERNAL_ERROR';
    }

    const correlationCtx = getCorrelationContext();
    // Use the sanitized correlation context — never reflect the raw client header
    // (prevents log/response injection; PENTEST H-2 / H-3).
    const traceId = correlationCtx?.trace_id || crypto.randomUUID();

    const logData: Record<string, unknown> = {
      event: 'http_exception',
      trace_id: traceId,
      span_id: correlationCtx?.span_id,
      req_id: correlationCtx?.req_id,
      method: request.method,
      url: request.url,
      status_code: status,
      error_code: errorCode,
      message,
    };

    if (exception instanceof Error && !(exception instanceof HttpException)) {
      logData.err = {
        type: exception.constructor.name,
        message: exception.message,
        stack: exception.stack,
      };
    } else if (exception instanceof HttpException && status >= 500) {
      logData.err = {
        type: exception.constructor.name,
        message: exception.message,
        stack: exception.stack,
      };
    }

    // Severity by class: 5xx = server fault (error); 404 = expected absent
    // resource (debug — quiet in production, visible in DEV); other 4xx =
    // client errors (warn). Keeps expected empty states (e.g. "no payment plan
    // for the current month") out of error logs.
    const logMsg = `${request.method} ${request.url} ${status} ${errorCode}`;
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      logger.error(logData, logMsg);
    } else if (status === HttpStatus.NOT_FOUND) {
      logger.debug(logData, logMsg);
    } else {
      logger.warn(logData, logMsg);
    }

    response.status(status).json({
      statusCode: status,
      errorCode,
      message: Array.isArray(message) ? message : [message],
      traceId,
      timestamp: new Date().toISOString(),
    });
  }
}
