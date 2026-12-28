import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsISO8601, IsNotEmpty, IsNumber, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { Trim } from '../../common/http/validation';
import { ACCOUNT_KINDS, type AccountKind } from './accounts.schemas';

const MOST = 1_000_000_000;
const Day = (description: string): PropertyDecorator => (target, key) => {
  ApiProperty({ example: '2026-04-01', description })(target, key);
  Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Choose a date' })(target, key);
  IsISO8601({ strict: true }, { message: 'Choose a date' })(target, key);
};
const Balance = (least: number): PropertyDecorator => (target, key) => {
  ApiProperty({ example: 12_500, description: least < 0 ? 'Less than 0 for an overdraft' : undefined })(target, key);
  IsNumber({ maxDecimalPlaces: 3 }, { message: 'Enter the balance' })(target, key);
  Min(least, { message: least < 0 ? 'This is too low' : 'Cash cannot be less than 0' })(target, key);
  Max(MOST, { message: 'This is too high' })(target, key);
};
const Name = (): PropertyDecorator => (target, key) => {
  ApiProperty({ example: 'HDFC Bank' })(target, key);
  Trim()(target, key);
  IsString()(target, key);
  MaxLength(60)(target, key);
  IsNotEmpty({ message: 'Enter the name' })(target, key);
};
const Last4 = (): PropertyDecorator => (target, key) => {
  ApiProperty({ example: '4821', description: 'The last 4 digits of its number, or empty. The whole number is not needed' })(target, key);
  Trim()(target, key);
  Matches(/^(\d{4})?$/, { message: 'Enter the last 4 digits' })(target, key);
};
const AccountId = (description: string): PropertyDecorator => (target, key) => {
  ApiProperty({ format: 'uuid', description })(target, key);
  IsUUID(undefined, { message: 'Choose an account' })(target, key);
};

export class StartAccountsDto {
  @Day('The balances are from the morning of this day. Bills count from it on')
  startDate: string;
  @Balance(0)
  cashBalance: number;
  @Name()
  bankName: string;
  @Last4()
  bankLast4: string;
  @Balance(-MOST)
  bankBalance: number;
}

export class AccountDto {
  @Name()
  name: string;
  @Last4()
  last4: string;
  @Balance(-MOST)
  openingBalance: number;
  @Day('The start balance is from the morning of this day')
  openedOn: string;
}
export class NewAccountDto extends AccountDto {
  @ApiProperty({ enum: ACCOUNT_KINDS }) @IsIn(ACCOUNT_KINDS, { message: 'Choose the kind' })
  kind: AccountKind;
}

export class AccountStatusDto {
  @ApiProperty({ description: 'False: it is not used any more. Its money and history stay' }) @IsBoolean()
  active: boolean;
}

export class StartDateDto {
  @Day('Accounts that began on the old start date move with it')
  startDate: string;
}

export class SalesRouteDto {
  @Day('Bills from this day on. Earlier days keep their accounts')
  from: string;
  @AccountId('A cash account')
  cash: string;
  @AccountId('Not a cash account')
  upi: string;
  @AccountId('Not a cash account')
  card: string;
}

export class AccountView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: ACCOUNT_KINDS }) kind: AccountKind;
  @ApiProperty() last4: string;
  @ApiProperty() openedOn: string;
  @ApiProperty() openingBalance: number;
  @ApiProperty({ description: 'Since then: bills, approved income, transfers, and cash that was too much at a closing' }) moneyIn: number;
  @ApiProperty({ description: 'Since then: refunds, approved expenses, transfers, and cash that was missing at a closing' }) moneyOut: number;
  @ApiProperty() balance: number;
  @ApiProperty() active: boolean;
  @ApiProperty({ description: 'Bills, expenses, income or transfers used it at some time, so it cannot be deleted' }) used: boolean;
}
export class AccountsView {
  @ApiProperty({ example: '2026-12-28', description: 'In the timezone of the business' }) today: string;
  @ApiProperty({ type: String, nullable: true, description: 'Null: accounts were not started yet' }) startDate: string | null;
  @ApiProperty({ type: SalesRouteDto, nullable: true, description: 'Where the money of bills goes now' }) sales: SalesRouteDto | null;
  @ApiProperty({ type: [AccountView] }) accounts: AccountView[];
  @ApiProperty({ description: 'All balances together' }) total: number;
}
