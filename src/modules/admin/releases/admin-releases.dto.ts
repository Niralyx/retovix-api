import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsISO8601, IsNotEmpty, IsString, Matches, MaxLength, ValidateIf, ValidateNested } from 'class-validator';
import { Trim } from '../../../common/http/validation';
import { ReleaseView } from '../../releases/releases.dto';
import {
  ENTRY_CATEGORIES, type EntryCategory, RELEASE_PRIORITIES, RELEASE_STATUSES, type ReleasePriority, type ReleaseStatus,
} from '../../releases/releases.schemas';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class ReleaseEntryDto {
  @ApiProperty({ enum: ENTRY_CATEGORIES }) @IsIn(ENTRY_CATEGORIES, { message: 'Select a kind' }) category: EntryCategory;
  @ApiProperty({ example: 'Batch numbers with expiry dates' }) @Trim() @IsString() @MaxLength(300) @IsNotEmpty({ message: 'Write what changes' }) text: string;
}
export class ReleaseDto {
  @ApiProperty({ example: '2.0' }) @Trim() @Matches(/^\d{1,3}\.\d{1,3}(\.\d{1,3})?$/, { message: 'Use a number such as 2.0 or 2.0.1' }) number: string;
  @ApiProperty({ example: 'Faster counters' }) @Trim() @IsString() @MaxLength(100) @IsNotEmpty({ message: 'Enter a name' }) name: string;
  @ApiProperty() @Trim() @IsString() @MaxLength(1000) @IsNotEmpty({ message: 'Enter a description' }) description: string;
  @ApiProperty({ enum: RELEASE_STATUSES, description: '`released` only for a version that is published already; POST …/publish does that' })
  @IsIn(RELEASE_STATUSES, { message: 'Select a status' }) status: ReleaseStatus;
  @ApiProperty({ type: String, nullable: true, example: '2027-01-15', description: 'Only for a released version' })
  @ValidateIf(({ status }: ReleaseDto) => status === 'released') @Matches(DAY, { message: 'Choose a date' }) @IsISO8601({ strict: true }, { message: 'Choose a date' })
  releaseDate: string | null;
  @ApiProperty({ example: 'Early 2027', description: 'Shops read it. Empty: nothing is promised' }) @Trim() @IsString() @MaxLength(60) expected: string;
  @ApiProperty({ enum: RELEASE_PRIORITIES }) @IsIn(RELEASE_PRIORITIES, { message: 'Select a priority' }) priority: ReleasePriority;
  @ApiProperty({ description: 'False: shops do not see it' }) @IsBoolean() visible: boolean;
  @ApiProperty({ type: [ReleaseEntryDto] }) @IsArray() @ArrayMaxSize(100, { message: 'At most 100 changes' }) @ValidateNested({ each: true }) @Type(() => ReleaseEntryDto)
  entries: ReleaseEntryDto[];
}
export class PublishReleaseDto {
  @ApiProperty({ example: '2027-01-15', description: 'Today or earlier' }) @Matches(DAY, { message: 'Choose a date' }) @IsISO8601({ strict: true }, { message: 'Choose a date' }) releaseDate: string;
}
export class AdminReleaseView extends ReleaseView {
  @ApiProperty({ enum: RELEASE_PRIORITIES }) priority: ReleasePriority;
  @ApiProperty() visible: boolean;
  @ApiProperty() createdAt: string;
  @ApiProperty() updatedAt: string;
}
