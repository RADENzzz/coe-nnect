// apps/backend/src/modules/faculty/faculty.service.ts
import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { abbrToFull, fullToAbbr } from '../../common/utils/day-mapping.util';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Faculty } from './entities/faculty.entity';
import { FacultyQualification } from './entities/faculty-qualification.entity';
import { Subject } from '../subjects/entities/subject.entity';
import { CreateFacultyDto } from './dto/create-faculty.dto';
import { UpdateFacultyDto } from './dto/update-faculty.dto';
import { CreateQualificationDto } from './dto/create-qualification.dto';
import { UpdateQualificationDto } from './dto/update-qualification.dto';
import { BulkDeleteQualificationsDto } from './dto/bulk-delete-qualifications.dto';
import { BulkAddQualificationsDto } from './dto/bulk-add-qualifications.dto';
import { FacultyPreference } from './entities/faculty-preference.entity';
import { CreateFacultyPreferenceDto } from './dto/create-faculty-preference.dto';
import { UpdateFacultyPreferenceDto } from './dto/update-faculty-preference.dto';
import { User } from '../users/entities/user.entity';
import { FacultyUnavailability } from './entities/faculty-unavailability.entity';
import { CreateFacultyUnavailabilityDto } from './dto/create-faculty-unavailability.dto';
import { UpdateFacultyUnavailabilityDto } from './dto/update-faculty-unavailability.dto';
import { DepartmentsService } from '../departments/departments.service';
import { Department } from '../departments/entities/department.entity';
import { SystemConfigService } from '../system-config/system-config.service';
import type { FacultyStatusSummaryRow } from './dto/faculty-status-summary.dto';

const FACULTY_MANAGEMENT_SWITCH_KEY =
  'dean_secretary_faculty_management_enabled';

function normalizeTime(t: string): string {
  return t.length === 5 ? `${t}:00` : t;
}

function isUniqueViolation(err: unknown): boolean {
  const code =
    (err as { code?: string } | null)?.code ??
    (err as { driverError?: { code?: string } } | null)?.driverError?.code;
  return code === '23505';
}

export interface BulkAddResult {
  added: number;
  qualifications: FacultyQualification[];
}

@Injectable()
export class FacultyService {
  constructor(
    @InjectRepository(Faculty)
    private readonly repo: Repository<Faculty>,
    @InjectRepository(FacultyQualification)
    private readonly quals: Repository<FacultyQualification>,
    @InjectRepository(FacultyPreference)
    private readonly prefs: Repository<FacultyPreference>,
    @InjectRepository(Subject)
    private readonly subjects: Repository<Subject>,
    @InjectRepository(FacultyUnavailability)
    private readonly unavailabilityRepo: Repository<FacultyUnavailability>,
    private readonly departments: DepartmentsService,
    private readonly config: SystemConfigService,
  ) {}

  /**
   * Dean/Secretary faculty management is opt-in. Department Heads keep their
   * department-scoped access regardless of the switch; other roles are
   * handled by the existing ownership checks.
   */
  private async assertFacultyManagementEnabled(
    profile: User | undefined,
  ): Promise<void> {
    if (
      profile?.role !== 'college_dean' &&
      profile?.role !== 'college_secretary'
    ) {
      return;
    }

    const enabled = await this.config.getSettingValue(
      FACULTY_MANAGEMENT_SWITCH_KEY,
    );
    if (enabled !== true) {
      throw new ForbiddenException(
        'Faculty management is disabled by system configuration.',
      );
    }
  }

  private async assertOwnership(
    facultyId: string,
    profile: User | undefined,
  ): Promise<Faculty> {
    if (!profile) {
      throw new ForbiddenException('Not authenticated');
    }

    await this.assertFacultyManagementEnabled(profile);

    const faculty = await this.findOne(facultyId);

    if (
      profile.role === 'administrator' ||
      profile.role === 'college_dean' ||
      profile.role === 'college_secretary'
    ) {
      return faculty;
    }

    if (profile.role !== 'department_head') {
      throw new ForbiddenException(
        'Only deans and department heads can modify faculty.',
      );
    }

    if (String(faculty.deptId) !== String(profile.deptId)) {
      throw new ForbiddenException(
        'You can only modify faculty in your own department.',
      );
    }

    return faculty;
  }

  findAll(): Promise<Faculty[]> {
    return this.repo.find({
      where: { isActive: true },
      order: { lastName: 'ASC', firstName: 'ASC' },
    });
  }

  findAllIncludingInactive(): Promise<Faculty[]> {
    return this.repo.find({
      order: { lastName: 'ASC', firstName: 'ASC' },
    });
  }

  async findOne(id: string): Promise<Faculty> {
    const found = await this.repo.findOne({ where: { facultyId: id } });
    if (!found) throw new NotFoundException('Faculty not found');
    return found;
  }

  async create(dto: CreateFacultyDto, profile: User): Promise<Faculty> {
    await this.assertFacultyManagementEnabled(profile);

    if (profile.role === 'department_head') {
      if (dto.deptId && String(dto.deptId) !== String(profile.deptId)) {
        throw new ForbiddenException(
          'You can only create faculty in your own department.',
        );
      }
      dto.deptId = profile.deptId as any;
    }

    // ── NEW: target dept must be active ──
    await this.departments.assertDepartmentActive(dto.deptId);

    const entity = this.repo.create({
      firstName: dto.firstName,
      lastName: dto.lastName,
      email: dto.email ?? null,
      contact: dto.contact ?? null,
      wmsuId: dto.wmsuId ?? null,
      employeeId: dto.employeeId ?? null,
      deptId: dto.deptId ?? null,
      designationId: dto.designationId ?? null,
      classification: dto.classification,
      requiredHours: dto.requiredHours ?? null,
    });
    return this.repo.save(entity);
  }

  async update(
    id: string,
    dto: UpdateFacultyDto,
    profile: User,
  ): Promise<Faculty> {
    const found = await this.assertOwnership(id, profile);

    if (
      profile.role === 'department_head' &&
      dto.deptId !== undefined &&
      String(dto.deptId) !== String(profile.deptId)
    ) {
      throw new ForbiddenException(
        'You cannot move faculty to a different department.',
      );
    }

    // ── NEW: current or target dept must be active ──
    if (dto.deptId !== undefined && dto.deptId !== found.deptId) {
      await this.departments.assertDepartmentActive(dto.deptId);
    } else {
      await this.departments.assertDepartmentActive(found.deptId);
    }

    const changesIdpOwnedIdentity =
      (dto.firstName !== undefined && dto.firstName !== found.firstName) ||
      (dto.lastName !== undefined && dto.lastName !== found.lastName) ||
      (dto.email !== undefined && (dto.email ?? null) !== found.email) ||
      (dto.contact !== undefined && (dto.contact ?? null) !== found.contact) ||
      (dto.wmsuId !== undefined && (dto.wmsuId ?? null) !== found.wmsuId) ||
      (dto.employeeId !== undefined &&
        (dto.employeeId ?? null) !== found.employeeId) ||
      (dto.deptId !== undefined && (dto.deptId ?? null) !== found.deptId);

    if (dto.firstName !== undefined) found.firstName = dto.firstName;
    if (dto.lastName !== undefined) found.lastName = dto.lastName;
    if (dto.email !== undefined) found.email = dto.email ?? null;
    if (dto.contact !== undefined) found.contact = dto.contact ?? null;
    if (dto.wmsuId !== undefined) found.wmsuId = dto.wmsuId ?? null;
    if (dto.employeeId !== undefined) found.employeeId = dto.employeeId ?? null;
    if (dto.deptId !== undefined) found.deptId = dto.deptId ?? null;
    if (dto.designationId !== undefined)
      found.designationId = dto.designationId ?? null;
    if (dto.classification !== undefined)
      found.classification = dto.classification;
    if (dto.requiredHours !== undefined)
      found.requiredHours = dto.requiredHours ?? null;

    // Contract 3.3 — an edit to an IDP-owned identity field marks the row as
    // pending so an incoming IDP update is rejected until it is reconciled.
    if (changesIdpOwnedIdentity) {
      found.syncStatus = 'pending';
    }

    return this.repo.save(found);
  }

  async toggleActive(id: string, profile: User): Promise<Faculty> {
    const found = await this.assertOwnership(id, profile);
    await this.departments.assertDepartmentActive(found.deptId);
    found.isActive = !found.isActive;
    // is_active is IDP-owned; mark the row pending for the next reconciliation.
    found.syncStatus = 'pending';
    return this.repo.save(found);
  }

  async remove(id: string, profile: User): Promise<{ success: boolean }> {
    const found = await this.assertOwnership(id, profile);
    await this.departments.assertDepartmentActive(found.deptId);
    await this.repo.remove(found);
    return { success: true };
  }

  async getStatusSummary(deptId?: string): Promise<FacultyStatusSummaryRow[]> {
    const facultyQuery = this.repo
      .createQueryBuilder('f')
      .select(['f.faculty_id AS faculty_id']);

    if (deptId) {
      facultyQuery.where('f.dept_id = :deptId', { deptId });
    }

    const facultyRows = (await facultyQuery.getRawMany()) as {
      faculty_id: string;
    }[];

    if (facultyRows.length === 0) return [];

    const ids = facultyRows.map((r) => String(r.faculty_id));

    const [qualCounts, prefCounts, unavailCounts] = await Promise.all([
      this.quals
        .createQueryBuilder('q')
        .select('q.faculty_id', 'facultyId')
        .addSelect('COUNT(*)', 'count')
        .where('q.faculty_id IN (:...ids)', { ids })
        .groupBy('q.faculty_id')
        .getRawMany<{ facultyId: string; count: string }>(),
      this.prefs
        .createQueryBuilder('p')
        .select('p.faculty_id', 'facultyId')
        .addSelect('COUNT(*)', 'count')
        .where('p.faculty_id IN (:...ids)', { ids })
        .groupBy('p.faculty_id')
        .getRawMany<{ facultyId: string; count: string }>(),
      this.unavailabilityRepo
        .createQueryBuilder('u')
        .select('u.faculty_id', 'facultyId')
        .addSelect('COUNT(*)', 'count')
        .where('u.faculty_id IN (:...ids)', { ids })
        .groupBy('u.faculty_id')
        .getRawMany<{ facultyId: string; count: string }>(),
    ]);

    const toMap = (
      rows: { facultyId: string; count: string }[],
    ): Map<string, number> => {
      const m = new Map<string, number>();
      for (const r of rows) m.set(String(r.facultyId), Number(r.count));
      return m;
    };

    const qMap = toMap(qualCounts);
    const pMap = toMap(prefCounts);
    const uMap = toMap(unavailCounts);

    return facultyRows.map((row) => {
      const id = String(row.faculty_id);
      const qc = qMap.get(id) ?? 0;
      const pc = pMap.get(id) ?? 0;
      const uc = uMap.get(id) ?? 0;
      return {
        facultyId: id,
        qualificationCount: qc,
        hasQualifications: qc > 0,
        preferenceCount: pc,
        hasPreferences: pc > 0,
        unavailabilityCount: uc,
        hasUnavailability: uc > 0,
      };
    });
  }

  async findQualifications(facultyId: string): Promise<FacultyQualification[]> {
    await this.findOne(facultyId);
    return this.quals.find({
      where: { facultyId },
      relations: ['subject'],
      order: { qualId: 'ASC' },
    });
  }

  /**
   * Faculty qualified to teach one subject.
   *
   * Deliberately college-wide: a department head plotting a minor subject
   * needs to see qualified faculty in other departments. The cross-department
   * faculty-request gate still runs when the plot is saved.
   */
  async findQualifiedFaculty(subjectId: string): Promise<
    Array<{
      facultyId: string;
      firstName: string;
      lastName: string;
      deptId: string | null;
      deptCode: string | null;
      deptName: string | null;
      classification: string;
      requiredHours: number | null;
      qualId: string;
    }>
  > {
    const subject = await this.subjects.findOne({ where: { subjectId } });
    if (!subject) throw new NotFoundException('Subject not found');

    const rows = await this.quals
      .createQueryBuilder('q')
      .innerJoin(Faculty, 'f', 'f.faculty_id = q.faculty_id')
      .leftJoin(Department, 'd', 'd.dept_id = f.dept_id')
      .where('q.subject_id = :subjectId', { subjectId })
      .andWhere('f.is_active = true')
      .select([
        'f.faculty_id AS "facultyId"',
        'f.first_name AS "firstName"',
        'f.last_name AS "lastName"',
        'f.dept_id AS "deptId"',
        'f.classification AS "classification"',
        'f.required_hours AS "requiredHours"',
        'd.dept_code AS "deptCode"',
        'd.dept_name AS "deptName"',
        'q.qual_id AS "qualId"',
      ])
      .orderBy('f.last_name', 'ASC')
      .addOrderBy('f.first_name', 'ASC')
      .getRawMany<{
        facultyId: string;
        firstName: string;
        lastName: string;
        deptId: string | null;
        classification: string;
        requiredHours: string | null;
        deptCode: string | null;
        deptName: string | null;
        qualId: string;
      }>();

    return rows.map((row) => ({
      facultyId: String(row.facultyId),
      firstName: row.firstName,
      lastName: row.lastName,
      deptId: row.deptId != null ? String(row.deptId) : null,
      deptCode: row.deptCode ?? null,
      deptName: row.deptName ?? null,
      classification: row.classification,
      requiredHours:
        row.requiredHours != null ? Number(row.requiredHours) : null,
      qualId: String(row.qualId),
    }));
  }

  /**
   * Inverse of {@link findQualifiedFaculty} for a set of subjects.
   *
   * Returns one row per (faculty, subject) qualification so the plotting
   * workspace can group the backlog by the teacher who can actually take it.
   */
  async findQualifiedFacultyForSubjects(subjectIds: string[]): Promise<
    Array<{
      subjectId: string;
      facultyId: string;
      firstName: string;
      lastName: string;
      deptId: string | null;
      deptCode: string | null;
      deptName: string | null;
      classification: string;
      requiredHours: number | null;
      qualId: string;
    }>
  > {
    const ids = Array.from(new Set(subjectIds.filter(Boolean)));
    if (ids.length === 0) return [];

    const rows = await this.quals
      .createQueryBuilder('q')
      .innerJoin(Faculty, 'f', 'f.faculty_id = q.faculty_id')
      .leftJoin(Department, 'd', 'd.dept_id = f.dept_id')
      .where('q.subject_id IN (:...ids)', { ids })
      .andWhere('f.is_active = true')
      .select([
        'q.subject_id AS "subjectId"',
        'f.faculty_id AS "facultyId"',
        'f.first_name AS "firstName"',
        'f.last_name AS "lastName"',
        'f.dept_id AS "deptId"',
        'f.classification AS "classification"',
        'f.required_hours AS "requiredHours"',
        'd.dept_code AS "deptCode"',
        'd.dept_name AS "deptName"',
        'q.qual_id AS "qualId"',
      ])
      .orderBy('f.last_name', 'ASC')
      .addOrderBy('f.first_name', 'ASC')
      .getRawMany<{
        subjectId: string;
        facultyId: string;
        firstName: string;
        lastName: string;
        deptId: string | null;
        classification: string;
        requiredHours: string | null;
        deptCode: string | null;
        deptName: string | null;
        qualId: string;
      }>();

    return rows.map((row) => ({
      subjectId: String(row.subjectId),
      facultyId: String(row.facultyId),
      firstName: row.firstName,
      lastName: row.lastName,
      deptId: row.deptId != null ? String(row.deptId) : null,
      deptCode: row.deptCode ?? null,
      deptName: row.deptName ?? null,
      classification: row.classification,
      requiredHours:
        row.requiredHours != null ? Number(row.requiredHours) : null,
      qualId: String(row.qualId),
    }));
  }

  async addQualification(
    facultyId: string,
    dto: CreateQualificationDto,
    profile: User,
  ): Promise<FacultyQualification> {
    const faculty = await this.assertOwnership(facultyId, profile);
    await this.departments.assertDepartmentActive(faculty.deptId);

    const subject = await this.subjects.findOne({
      where: { subjectId: dto.subjectId },
    });
    if (!subject) {
      throw new BadRequestException('Subject not found.');
    }

    const existing = await this.quals.findOne({
      where: { facultyId, subjectId: dto.subjectId },
    });
    if (existing) {
      throw new ConflictException(
        `"${subject.subjectCode}" is already in this faculty's qualification list.`,
      );
    }

    const entity = this.quals.create({
      facultyId,
      subjectId: dto.subjectId,
      sourceSystem: dto.sourceSystem ?? null,
    });
    const saved = await this.quals.save(entity);
    return this.quals.findOne({
      where: { qualId: saved.qualId },
      relations: ['subject'],
    }) as Promise<FacultyQualification>;
  }

  /**
   * Idempotent bulk add. Already-qualified subjects and concurrent duplicate
   * inserts are skipped so one race cannot fail the whole batch.
   */
  async addQualifications(
    facultyId: string,
    dto: BulkAddQualificationsDto,
    profile: User,
  ): Promise<BulkAddResult> {
    const faculty = await this.assertOwnership(facultyId, profile);
    await this.departments.assertDepartmentActive(faculty.deptId);

    const ids = [...new Set(dto.subjectIds.map(String))];
    if (ids.length === 0) {
      throw new BadRequestException('No subjects selected.');
    }

    const subjects = await this.subjects.find({
      where: { subjectId: In(ids) },
    });
    if (subjects.length !== ids.length) {
      throw new BadRequestException('Subject not found.');
    }

    const existing = await this.quals.find({
      where: { facultyId, subjectId: In(ids) },
    });
    const existingIds = new Set(existing.map((q) => String(q.subjectId)));

    let added = 0;
    for (const subjectId of ids) {
      if (existingIds.has(subjectId)) continue;
      const entity = this.quals.create({
        facultyId,
        subjectId,
        sourceSystem: null,
      });
      try {
        await this.quals.save(entity);
        added += 1;
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
      }
    }

    const qualifications = await this.quals.find({
      where: { facultyId, subjectId: In(ids) },
      relations: ['subject'],
    });
    return { added, qualifications: qualifications as FacultyQualification[] };
  }

  async updateQualification(
    facultyId: string,
    qualId: string,
    dto: UpdateQualificationDto,
    profile: User,
  ): Promise<FacultyQualification> {
    const faculty = await this.assertOwnership(facultyId, profile);
    await this.departments.assertDepartmentActive(faculty.deptId);

    const found = await this.quals.findOne({
      where: { qualId, facultyId },
    });
    if (!found) throw new NotFoundException('Qualification not found');

    if (dto.subjectId !== undefined && dto.subjectId !== found.subjectId) {
      const subject = await this.subjects.findOne({
        where: { subjectId: dto.subjectId },
      });
      if (!subject) {
        throw new BadRequestException('Subject not found.');
      }
      const clash = await this.quals.findOne({
        where: { facultyId, subjectId: dto.subjectId },
      });
      if (clash) {
        throw new ConflictException(
          `"${subject.subjectCode}" is already in this faculty's qualification list.`,
        );
      }
      found.subjectId = dto.subjectId;
    }

    if (dto.sourceSystem !== undefined) {
      found.sourceSystem = dto.sourceSystem ?? null;
    }

    await this.quals.save(found);
    return this.quals.findOne({
      where: { qualId },
      relations: ['subject'],
    }) as Promise<FacultyQualification>;
  }

  async removeQualification(
    facultyId: string,
    qualId: string,
    profile: User,
  ): Promise<{ success: boolean }> {
    const faculty = await this.assertOwnership(facultyId, profile);
    await this.departments.assertDepartmentActive(faculty.deptId);
    const found = await this.quals.findOne({
      where: { qualId, facultyId },
    });
    if (!found) throw new NotFoundException('Qualification not found');
    await this.quals.remove(found);
    return { success: true };
  }

  /**
   * Batch delete — removes every qualification in `dto.qualIds` that
   * belongs to this faculty in a single statement.
   *
   * Ids that do not belong to the faculty are silently ignored, so a
   * stale list in the UI cannot delete another faculty's rows. Returns
   * the number of rows actually deleted.
   */
  async removeQualifications(
    facultyId: string,
    dto: BulkDeleteQualificationsDto,
    profile: User,
  ): Promise<{ deleted: number }> {
    const faculty = await this.assertOwnership(facultyId, profile);
    await this.departments.assertDepartmentActive(faculty.deptId);

    const qualIds = [...new Set(dto.qualIds)];
    if (qualIds.length === 0) {
      throw new BadRequestException('No qualifications selected.');
    }

    const result = await this.quals.delete({
      facultyId,
      qualId: In(qualIds),
    });
    const deleted = result.affected ?? 0;

    if (deleted === 0) {
      throw new NotFoundException('Qualifications not found');
    }
    return { deleted };
  }

  async findPreferences(facultyId: string): Promise<FacultyPreference[]> {
    await this.findOne(facultyId);
    const rows = await this.prefs.find({
      where: { facultyId },
      order: { preferenceId: 'ASC' },
    });
    return rows.map((r) => ({
      ...r,
      preferredDay: fullToAbbr(r.preferredDay) as any,
    }));
  }

  async addPreference(
    facultyId: string,
    dto: CreateFacultyPreferenceDto,
    profile: User,
  ): Promise<FacultyPreference> {
    const faculty = await this.assertOwnership(facultyId, profile);
    await this.departments.assertDepartmentActive(faculty.deptId);

    const start = normalizeTime(dto.preferredStartTime);
    const end = normalizeTime(dto.preferredEndTime);
    if (start >= end) {
      throw new BadRequestException(
        'preferredStartTime must be earlier than preferredEndTime.',
      );
    }

    const existing = await this.prefs.findOne({
      where: {
        facultyId,
        preferredDay: abbrToFull(dto.preferredDay) as any,
        preferredStartTime: start,
        preferredEndTime: end,
      },
    });
    if (existing) {
      throw new ConflictException(
        'This preference window already exists for this faculty member.',
      );
    }

    const entity = this.prefs.create({
      facultyId,
      preferredDay: abbrToFull(dto.preferredDay) as any,
      preferredStartTime: start,
      preferredEndTime: end,
    });
    const saved = await this.prefs.save(entity);
    return {
      ...saved,
      preferredDay: fullToAbbr(saved.preferredDay as unknown as string) as any,
    };
  }

  async updatePreference(
    facultyId: string,
    preferenceId: string,
    dto: UpdateFacultyPreferenceDto,
    profile: User,
  ): Promise<FacultyPreference> {
    const faculty = await this.assertOwnership(facultyId, profile);
    await this.departments.assertDepartmentActive(faculty.deptId);

    const found = await this.prefs.findOne({
      where: { preferenceId, facultyId },
    });
    if (!found) throw new NotFoundException('Preference not found');

    const day = dto.preferredDay
      ? abbrToFull(dto.preferredDay)
      : found.preferredDay;
    const start = dto.preferredStartTime
      ? normalizeTime(dto.preferredStartTime)
      : found.preferredStartTime;
    const end = dto.preferredEndTime
      ? normalizeTime(dto.preferredEndTime)
      : found.preferredEndTime;

    if (start >= end) {
      throw new BadRequestException(
        'preferredStartTime must be earlier than preferredEndTime.',
      );
    }

    found.preferredDay = day as any;
    found.preferredStartTime = start;
    found.preferredEndTime = end;
    const saved = await this.prefs.save(found);
    return {
      ...saved,
      preferredDay: fullToAbbr(saved.preferredDay as unknown as string) as any,
    };
  }

  async removePreference(
    facultyId: string,
    preferenceId: string,
    profile: User,
  ): Promise<{ success: boolean }> {
    const faculty = await this.assertOwnership(facultyId, profile);
    await this.departments.assertDepartmentActive(faculty.deptId);

    const found = await this.prefs.findOne({
      where: { preferenceId, facultyId },
    });
    if (!found) throw new NotFoundException('Preference not found');
    await this.prefs.remove(found);
    return { success: true };
  }

  async findUnavailability(
    facultyId: string,
    termId?: string,
  ): Promise<FacultyUnavailability[]> {
    await this.findOne(facultyId);

    const qb = this.unavailabilityRepo
      .createQueryBuilder('u')
      .where('u.faculty_id = :facultyId', { facultyId })
      .orderBy('u.day_of_week', 'ASC')
      .addOrderBy('u.start_time', 'ASC');

    if (termId) {
      qb.andWhere('(u.term_id = :termId OR u.term_id IS NULL)', { termId });
    }

    return qb.getMany();
  }

  async addUnavailability(
    facultyId: string,
    dto: CreateFacultyUnavailabilityDto,
    profile: User,
  ): Promise<FacultyUnavailability> {
    const faculty = await this.assertOwnership(facultyId, profile);
    await this.departments.assertDepartmentActive(faculty.deptId);

    if (dto.startTime >= dto.endTime) {
      throw new BadRequestException('endTime must be after startTime');
    }

    const entity = this.unavailabilityRepo.create({
      facultyId,
      termId: dto.termId ?? null,
      dayOfWeek: dto.dayOfWeek,
      startTime: this.normalizeTime(dto.startTime),
      endTime: this.normalizeTime(dto.endTime),
      reason: dto.reason ?? null,
      source: 'local',
      externalId: null,
      syncedAt: null,
    });

    return this.unavailabilityRepo.save(entity);
  }

  async updateUnavailability(
    facultyId: string,
    unavailabilityId: string,
    dto: UpdateFacultyUnavailabilityDto,
    profile: User,
  ): Promise<FacultyUnavailability> {
    const faculty = await this.assertOwnership(facultyId, profile);
    await this.departments.assertDepartmentActive(faculty.deptId);

    const found = await this.unavailabilityRepo.findOne({
      where: { unavailabilityId, facultyId },
    });
    if (!found) {
      throw new NotFoundException(
        `Unavailability block ${unavailabilityId} not found for faculty ${facultyId}`,
      );
    }

    if (dto.dayOfWeek !== undefined) found.dayOfWeek = dto.dayOfWeek;
    if (dto.startTime !== undefined) {
      found.startTime = this.normalizeTime(dto.startTime);
    }
    if (dto.endTime !== undefined) {
      found.endTime = this.normalizeTime(dto.endTime);
    }
    if (dto.reason !== undefined) found.reason = dto.reason ?? null;
    if (dto.termId !== undefined) found.termId = dto.termId ?? null;

    if (found.startTime >= found.endTime) {
      throw new BadRequestException('endTime must be after startTime');
    }

    return this.unavailabilityRepo.save(found);
  }

  async removeUnavailability(
    facultyId: string,
    unavailabilityId: string,
    profile: User,
  ): Promise<{ success: boolean }> {
    const faculty = await this.assertOwnership(facultyId, profile);
    await this.departments.assertDepartmentActive(faculty.deptId);

    const found = await this.unavailabilityRepo.findOne({
      where: { unavailabilityId, facultyId },
    });
    if (!found) {
      throw new NotFoundException(
        `Unavailability block ${unavailabilityId} not found for faculty ${facultyId}`,
      );
    }

    await this.unavailabilityRepo.remove(found);
    return { success: true };
  }

  private normalizeTime(t: string): string {
    return /^\d{2}:\d{2}$/.test(t) ? `${t}:00` : t;
  }
}
