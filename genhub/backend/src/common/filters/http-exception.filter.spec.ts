import { ArgumentsHost, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { HttpExceptionFilter } from './http-exception.filter';

function run(exception: unknown) {
  const json = jest.fn();
  const status = jest.fn(() => ({ json }));
  const request = { method: 'GET', path: '/a', url: '/a?token=bi-mat' };
  new HttpExceptionFilter().catch(exception, {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => request,
    }),
  } as unknown as ArgumentsHost);
  return status;
}

describe('HttpExceptionFilter', () => {
  const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  beforeEach(() => log.mockClear());

  it('trả 409 khi trùng khóa duy nhất', () => {
    const error = new Prisma.PrismaClientKnownRequestError('dup', {
      code: 'P2002',
      clientVersion: 'x',
    });
    expect(run(error)).toHaveBeenCalledWith(409);
    expect(log).not.toHaveBeenCalled();
  });

  it('ghi log lỗi bất ngờ, không kèm query string', () => {
    const error = new Error('hỏng');
    expect(run(error)).toHaveBeenCalledWith(500);
    expect(log).toHaveBeenCalledWith('GET /a -> 500', error.stack);
  });

  it('giữ mã 413 khi dữ liệu gửi lên quá lớn', () => {
    const error = Object.assign(new Error('request entity too large'), {
      status: 413,
      expose: true,
    });
    expect(run(error)).toHaveBeenCalledWith(413);
    expect(log).not.toHaveBeenCalled();
  });

  it('không ghi dữ liệu khách trong lỗi của Prisma', () => {
    run(
      new Error(
        'Invalid `create()` invocation:\n\n{\n  data: {\n    customerNote: "bi-mat"\n  }\n}\n\nArgument missing',
      ),
    );
    const stack = String(log.mock.calls[0][1]);
    expect(stack).toContain('Argument missing');
    expect(stack).not.toContain('bi-mat');
  });
});
