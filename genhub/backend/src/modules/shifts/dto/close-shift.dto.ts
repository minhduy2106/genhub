import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class CloseShiftDto {
  @IsInt({ message: 'Tiền cuối ca phải là số nguyên' })
  @Min(0, { message: 'Tiền cuối ca không được âm' })
  @Max(999_999_999_999, { message: 'Tiền cuối ca quá lớn' })
  closingCash: number;

  @IsOptional()
  @IsString()
  notes?: string;
}
