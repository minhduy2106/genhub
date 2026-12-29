import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  IsNumber,
  IsArray,
  ArrayMinSize,
  ValidateNested,
  IsInt,
  IsIn,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

export class PosOrderItemDto {
  @IsUUID() productId: string;
  @IsOptional() @IsUUID() variantId?: string;
  @IsInt() @Min(1) quantity: number;
  @IsNumber() @Min(0) unitPrice: number;
  @IsOptional()
  @IsInt({ message: 'Giảm giá phải là số tiền chẵn đồng' })
  @Min(0)
  discountAmount?: number;
}

export class PosPaymentDto {
  @IsIn(['cash', 'card', 'bank_transfer'], {
    message: 'Phương thức thanh toán không hợp lệ',
  })
  method: string;

  @IsInt({ message: 'Số tiền thanh toán phải là số tiền chẵn đồng' })
  @Min(0)
  amount: number;
}

export class CreatePosOrderDto {
  @IsOptional() @IsUUID() clientRequestId?: string;

  @IsOptional() @IsUUID() customerId?: string;

  @IsOptional() @IsNotEmpty() @IsString() customerName?: string;
  @IsOptional() @IsNotEmpty() @IsString() customerPhone?: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Đơn hàng phải có ít nhất 1 sản phẩm' })
  @ValidateNested({ each: true })
  @Type(() => PosOrderItemDto)
  items: PosOrderItemDto[];

  @IsArray()
  @ArrayMinSize(1, { message: 'Cần có ít nhất 1 phương thức thanh toán' })
  @ValidateNested({ each: true })
  @Type(() => PosPaymentDto)
  payments: PosPaymentDto[];

  @IsOptional()
  @IsInt({ message: 'Giảm giá phải là số tiền chẵn đồng' })
  @Min(0)
  discountAmount?: number;

  @IsOptional()
  @IsIn(['fixed'], { message: 'Loại giảm giá không hợp lệ' })
  discountType?: string;

  @IsOptional() @IsString() couponCode?: string;
  @IsOptional() @IsString() customerNote?: string;
}
