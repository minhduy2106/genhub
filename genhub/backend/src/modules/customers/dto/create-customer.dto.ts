import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateCustomerDto {
  @IsString()
  @IsNotEmpty({ message: 'Họ tên khách hàng không được để trống' })
  @MaxLength(255, { message: 'Họ tên khách hàng tối đa 255 ký tự' })
  fullName: string;

  @IsOptional()
  @IsString()
  @MaxLength(20, { message: 'Số điện thoại tối đa 20 ký tự' })
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'Email tối đa 255 ký tự' })
  email?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50, { message: 'Mã khách hàng tối đa 50 ký tự' })
  code?: string;
}
