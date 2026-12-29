import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  IsBoolean,
  IsNumber,
  IsArray,
  ValidateNested,
  IsInt,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

// Hai chuỗi rỗng sẽ trùng khóa duy nhất, null thì không
const EmptyToNull = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  );

export class CreateVariantDto {
  @IsString() @IsNotEmpty() name: string;
  @IsOptional() @IsString() @EmptyToNull() sku?: string;
  @IsOptional() @IsString() @EmptyToNull() barcode?: string;
  @IsNumber() @Min(0) price: number;
  @IsOptional() @IsNumber() @Min(0) costPrice?: number;
  @IsOptional() attributes?: Record<string, string>;
  @IsOptional() @IsInt() @Min(0) initialQuantity?: number;
}

export class CreateProductDto {
  @IsString()
  @IsNotEmpty({ message: 'Tên sản phẩm không được để trống' })
  name: string;

  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() @EmptyToNull() sku?: string;
  @IsOptional() @IsString() @EmptyToNull() barcode?: string;
  @IsOptional() @IsString() unit?: string;
  @IsOptional() @IsBoolean() hasVariants?: boolean;
  @IsOptional() @IsNumber() @Min(0) price?: number;
  @IsOptional() @IsNumber() @Min(0) costPrice?: number;
  @IsOptional() @IsNumber() @Min(0) comparePrice?: number;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsBoolean() isPosVisible?: boolean;
  @IsOptional() @IsArray() @IsString({ each: true }) tags?: string[];
  @IsOptional() attributes?: Record<string, unknown>;
  @IsOptional() @IsInt() @Min(0) initialQuantity?: number;
  @IsOptional() @IsInt() @Min(0) lowStockAlert?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateVariantDto)
  variants?: CreateVariantDto[];
}
