import { IsOptional, IsString } from 'class-validator';

export class UpdateOrderDto {
  @IsOptional() @IsString() customerNote?: string;
  @IsOptional() @IsString() internalNote?: string;
}
