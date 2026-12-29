import {
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class UpdateStoreDto {
  // name and settings are NOT NULL in the database, so null must fail here.
  @ValidateIf((dto: UpdateStoreDto) => dto.name !== undefined)
  @IsString()
  @IsNotEmpty({ message: 'Tên cửa hàng không được để trống' })
  @MaxLength(255, { message: 'Tên cửa hàng tối đa 255 ký tự' })
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20, { message: 'Số điện thoại tối đa 20 ký tự' })
  phone?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @ValidateIf((dto: UpdateStoreDto) => dto.settings !== undefined)
  @IsObject({ message: 'Cài đặt cửa hàng không hợp lệ' })
  settings?: Record<string, unknown>;
}
