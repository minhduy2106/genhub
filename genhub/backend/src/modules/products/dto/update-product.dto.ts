import {
  IsArray,
  IsOptional,
  IsUUID,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CreateProductDto, CreateVariantDto } from './create-product.dto';

export class UpdateVariantDto extends CreateVariantDto {
  @IsOptional() @IsUUID() id?: string;
}

export class UpdateProductDto extends CreateProductDto {
  // Không dùng IsOptional vì nó cho qua null, mà cột name không nhận null
  @ValidateIf((_, value) => value !== undefined)
  declare name: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateVariantDto)
  declare variants?: UpdateVariantDto[];
}
