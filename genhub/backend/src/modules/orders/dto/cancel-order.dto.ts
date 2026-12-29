import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString } from 'class-validator';

export class CancelOrderDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString({ message: 'Vui lòng nhập lý do hủy đơn' })
  @IsNotEmpty({ message: 'Vui lòng nhập lý do hủy đơn' })
  reason: string;
}
