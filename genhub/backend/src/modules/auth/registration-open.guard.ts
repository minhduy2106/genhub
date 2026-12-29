import { CanActivate, ForbiddenException, Injectable } from '@nestjs/common';

@Injectable()
export class RegistrationOpenGuard implements CanActivate {
  canActivate(): boolean {
    if (process.env.ALLOW_REGISTRATION === 'true') return true;
    throw new ForbiddenException(
      'Hệ thống không mở đăng ký. Vui lòng liên hệ chủ cửa hàng để được cấp tài khoản',
    );
  }
}
