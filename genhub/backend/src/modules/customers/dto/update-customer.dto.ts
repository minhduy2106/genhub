import {
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class UpdateCustomerDto {
  // Không dùng IsOptional vì nó cho qua null, trong khi cột này bắt buộc
  @ValidateIf((dto: UpdateCustomerDto) => dto.fullName !== undefined)
  @IsString()
  @IsNotEmpty({ message: 'Họ tên khách hàng không được để trống' })
  @MaxLength(255, { message: 'Họ tên khách hàng tối đa 255 ký tự' })
  fullName?: string;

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
  notes?: string;
}
