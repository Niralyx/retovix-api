import { ApiProperty } from '@nestjs/swagger';
import { ENTRY_CATEGORIES, type EntryCategory, RELEASE_STATUSES, type ReleaseStatus } from './releases.schemas';

export class ReleaseEntryView {
  @ApiProperty({ enum: ENTRY_CATEGORIES }) category: EntryCategory;
  @ApiProperty({ example: 'Hold a bill and continue it later' }) text: string;
}
export class ReleaseView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: '1.0' }) number: string;
  @ApiProperty({ example: 'First release' }) name: string;
  @ApiProperty() description: string;
  @ApiProperty({ enum: RELEASE_STATUSES }) status: ReleaseStatus;
  @ApiProperty({ type: String, nullable: true, example: '2027-01-15', description: 'Null: not released' }) releaseDate: string | null;
  @ApiProperty({ example: 'Early 2027', description: 'Empty: no period is known' }) expected: string;
  @ApiProperty({ type: [ReleaseEntryView], description: 'What changed, or what is planned' }) entries: ReleaseEntryView[];
}
export class ReleasesView {
  @ApiProperty({ type: String, nullable: true, description: 'Id of the newest released version, which everyone uses' }) latestId: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Id of the newest version when this person has not read about it' }) unreadId: string | null;
  @ApiProperty({ type: [ReleaseView], description: 'Highest number first' }) items: ReleaseView[];
}
