import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class UpdateSupplierDto {
  // Không dùng IsOptional vì nó cho qua null, trong khi cột này bắt buộc
  @ValidateIf((dto: UpdateSupplierDto) => dto.name !== undefined)
  @IsString()
  @IsNotEmpty({ message: 'Tên nhà cung cấp không được để trống' })
  @MaxLength(255, { message: 'Tên nhà cung cấp tối đa 255 ký tự' })
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'Tên người liên hệ tối đa 255 ký tự' })
  contactPerson?: string;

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
  @MaxLength(20, { message: 'Mã số thuế tối đa 20 ký tự' })
  taxCode?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @ValidateIf((dto: UpdateSupplierDto) => dto.isActive !== undefined)
  @IsBoolean()
  isActive?: boolean;
}
