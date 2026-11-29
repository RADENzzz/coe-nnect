import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNumberString,
} from 'class-validator';

export class BulkAddQualificationsDto {
  /** Subject ids (bigint columns, sent as strings). */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsNumberString({}, { each: true })
  subjectIds: string[];
}
