import { Transform } from 'class-transformer';

import { IsString, MinLength, MaxLength } from 'class-validator';

export class ReversePaymentDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;
}
