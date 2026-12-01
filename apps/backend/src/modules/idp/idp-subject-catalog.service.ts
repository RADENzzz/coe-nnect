import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Subject } from '../subjects/entities/subject.entity';
import type { IdpSubjectCatalogEntry } from './idp.types';

@Injectable()
export class IdpSubjectCatalogService {
  constructor(
    @InjectRepository(Subject)
    private readonly subjects: Repository<Subject>,
  ) {}

  async listSubjects(): Promise<IdpSubjectCatalogEntry[]> {
    const subjects = await this.subjects.find({
      order: { subjectCode: 'ASC' },
    });

    return subjects.map((subject) => ({
      subject_code: subject.subjectCode,
      subject_name: subject.title,
      is_active: subject.isActive,
    }));
  }
}
