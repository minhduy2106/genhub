import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  ConflictException,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Request, Response } from 'express';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    if (
      exception instanceof Prisma.PrismaClientKnownRequestError &&
      exception.code === 'P2002'
    ) {
      exception = new ConflictException(
        'Dữ liệu bị trùng với một mục đã có. Vui lòng kiểm tra lại',
      );
    }

    // body-parser rejects a request (e.g. 413) with its own error class
    if (
      exception instanceof Error &&
      'expose' in exception &&
      exception.expose === true &&
      'status' in exception
    ) {
      exception = new HttpException(
        'Dữ liệu gửi lên không hợp lệ hoặc quá lớn',
        Number(exception.status),
      );
    }

    let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Lỗi hệ thống';
    let code = 'INTERNAL_ERROR';
    let details: unknown = null;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const res = exception.getResponse();
      if (typeof res === 'string') {
        message = res;
      } else if (typeof res === 'object' && res !== null) {
        const obj = res as Record<string, unknown>;
        message = (obj.message as string) ?? message;
        code = (obj.error as string) ?? code;
        details = obj.details ?? null;
        if (Array.isArray(obj.message)) {
          message = (obj.message as string[]).join(', ');
        }
      }
    }

    if (status >= 500) {
      const { method, path } = ctx.getRequest<Request>();
      this.logger.error(
        `${method} ${path} -> ${status}`,
        // Prisma puts the whole query, customer data included, in its message
        exception instanceof Error
          ? exception.stack?.replace(/\{\n[\s\S]*\n\}/, '{...}')
          : String(exception),
      );
    }

    response.status(status).json({
      success: false,
      error: { code, message, details },
      timestamp: new Date().toISOString(),
    });
  }
}
