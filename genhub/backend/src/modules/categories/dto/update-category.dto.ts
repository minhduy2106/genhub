import { ValidateIf } from 'class-validator';
import { CreateCategoryDto } from './create-category.dto';

export class UpdateCategoryDto extends CreateCategoryDto {
  // Không dùng IsOptional vì nó cho qua null, mà cột name không nhận null
  @ValidateIf((_, value) => value !== undefined)
  declare name: string;
}
