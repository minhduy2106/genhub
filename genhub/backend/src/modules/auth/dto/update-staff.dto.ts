import { Transform } from 'class-transformer';
import { IsBoolean } from 'class-validator';

export class UpdateStaffDto {
  // Read the raw value: implicit conversion would turn the string "false" into true.
  @Transform(({ obj }: { obj: UpdateStaffDto }) => obj.isActive)
  @IsBoolean({ message: 'Trạng thái nhân viên không hợp lệ' })
  isActive!: boolean;
}
