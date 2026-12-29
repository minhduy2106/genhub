import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class OpenShiftDto {
  @IsOptional()
  @IsInt({ message: 'Tiền đầu ca phải là số nguyên' })
  @Min(0, { message: 'Tiền đầu ca không được âm' })
  @Max(999_999_999_999, { message: 'Tiền đầu ca quá lớn' })
  openingCash?: number;
}
