import { ApiProperty } from '@nestjs/swagger';

/** The open business, as the browser remembers it. */
export class TenantView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'siva-mart' }) slug: string;
}
