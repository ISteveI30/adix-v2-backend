import { Type } from 'class-transformer';

import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class PaymentAllocationDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  accountReceivableId!: number;

  @IsString()
  @Matches(/^\d{1,10}(\.\d{1,2})?$/)
  amount!: string;
}

export class PaymentMethodInputDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  paymentMethodId!: number;

  @IsString()
  @Matches(/^\d{1,10}(\.\d{1,2})?$/)
  amount!: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  reference?: string;
}

export class CreatePaymentDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  studentId!: number;

  @IsUUID('4')
  idempotencyKey!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique((item: PaymentAllocationDto) => item.accountReceivableId)
  @ValidateNested({ each: true })
  @Type(() => PaymentAllocationDto)
  allocations!: PaymentAllocationDto[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => PaymentMethodInputDto)
  methods!: PaymentMethodInputDto[];

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  observations?: string;
}
