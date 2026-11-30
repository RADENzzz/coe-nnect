import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { FacultyService } from './faculty.service';
import { CreateFacultyDto } from './dto/create-faculty.dto';
import { UpdateFacultyDto } from './dto/update-faculty.dto';
import { CreateQualificationDto } from './dto/create-qualification.dto';
import { UpdateQualificationDto } from './dto/update-qualification.dto';
import { BulkDeleteQualificationsDto } from './dto/bulk-delete-qualifications.dto';
import { BulkAddQualificationsDto } from './dto/bulk-add-qualifications.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { Auditable } from '../../common/decorators/auditable.decorator';
import { CreateFacultyPreferenceDto } from './dto/create-faculty-preference.dto';
import { UpdateFacultyPreferenceDto } from './dto/update-faculty-preference.dto';
import { CreateFacultyUnavailabilityDto } from './dto/create-faculty-unavailability.dto';
import { UpdateFacultyUnavailabilityDto } from './dto/update-faculty-unavailability.dto';
import { FacultyStatusSummaryQueryDto } from './dto/faculty-status-summary.dto';

/**
 * Faculty management.
 *
 * After the Admin→Dean consolidation:
 *   - The College Dean is the top user-facing role.
 *   - Department Heads may only touch faculty in their own department
 *     (enforced by FacultyService.assertOwnership).
 *
 * `administrator` is intentionally absent from every @Roles() list.
 * The hidden dev account still bypasses ownership checks at the
 * service layer (see FacultyService.assertOwnership) — but the API
 * surface treats the Dean as the top role.
 */
@ApiTags('Faculty')
@ApiBearerAuth('supabase-jwt')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('v1/faculty')
export class FacultyController {
  constructor(private readonly faculty: FacultyService) {}

  // ─────────────────────────────────────────────
  // IMPORTANT: static / nested routes MUST come
  // before `@Get(':id')` and `@Patch(':id')`.
  // ─────────────────────────────────────────────

  @Get()
  async findAll(@Query('includeInactive') includeInactive?: string) {
    const data =
      includeInactive === 'true'
        ? await this.faculty.findAllIncludingInactive()
        : await this.faculty.findAll();
    return { data };
  }

  // ── FR 3.1.3 — Bulk status summary (static prefix, before :id) ──

  @Get('status-summary')
  @Roles('college_dean', 'college_secretary', 'department_head')
  async getStatusSummary(@Query() query: FacultyStatusSummaryQueryDto) {
    const data = await this.faculty.getStatusSummary(query.deptId);
    return { data };
  }

  // ── Qualified faculty for one subject (static prefix, before :id) ──

  @Get('qualified')
  async findQualified(
    @Query('subjectId') subjectId?: string,
    @Query('subjectIds') subjectIds?: string,
  ) {
    if (subjectIds) {
      const ids = subjectIds
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);
      return { data: await this.faculty.findQualifiedFacultyForSubjects(ids) };
    }
    if (!subjectId) {
      throw new BadRequestException('subjectId is required.');
    }
    return { data: await this.faculty.findQualifiedFaculty(subjectId) };
  }

  // ── Qualifications ──

  @Get(':id/qualifications')
  async findQualifications(@Param('id') id: string) {
    return { data: await this.faculty.findQualifications(id) };
  }

  @Roles('college_dean', 'college_secretary', 'department_head')
  @Post(':id/qualifications')
  async addQualification(
    @Param('id') id: string,
    @Body() dto: CreateQualificationDto,
    @Req() req: any,
  ) {
    return { data: await this.faculty.addQualification(id, dto, req.profile) };
  }

  @Roles('college_dean', 'college_secretary', 'department_head')
  @Patch(':id/qualifications/:qualId')
  async updateQualification(
    @Param('id') id: string,
    @Param('qualId') qualId: string,
    @Body() dto: UpdateQualificationDto,
    @Req() req: any,
  ) {
    return {
      data: await this.faculty.updateQualification(
        id,
        qualId,
        dto,
        req.profile,
      ),
    };
  }

  @Roles('college_dean', 'college_secretary', 'department_head')
  @Post(':id/qualifications/bulk-add')
  @Auditable({
    action: 'faculty.qualification.bulk_add',
    source: 'Faculty',
  })
  async bulkAddQualifications(
    @Param('id') id: string,
    @Body() dto: BulkAddQualificationsDto,
    @Req() req: any,
  ) {
    return { data: await this.faculty.addQualifications(id, dto, req.profile) };
  }

  @Roles('college_dean', 'college_secretary', 'department_head')
  @Post(':id/qualifications/bulk-delete')
  @Auditable({
    action: 'faculty.qualification.bulk_delete',
    source: 'Faculty',
  })
  async bulkRemoveQualifications(
    @Param('id') id: string,
    @Body() dto: BulkDeleteQualificationsDto,
    @Req() req: any,
  ) {
    return {
      data: await this.faculty.removeQualifications(id, dto, req.profile),
    };
  }

  @Roles('college_dean', 'college_secretary', 'department_head')
  @Delete(':id/qualifications/:qualId')
  async removeQualification(
    @Param('id') id: string,
    @Param('qualId') qualId: string,
    @Req() req: any,
  ) {
    return this.faculty.removeQualification(id, qualId, req.profile);
  }

  // ── Preferences ──

  @Get(':id/preferences')
  async findPreferences(@Param('id') id: string) {
    return { data: await this.faculty.findPreferences(id) };
  }

  @Roles('college_dean', 'college_secretary', 'department_head')
  @Post(':id/preferences')
  async addPreference(
    @Param('id') id: string,
    @Body() dto: CreateFacultyPreferenceDto,
    @Req() req: any,
  ) {
    return { data: await this.faculty.addPreference(id, dto, req.profile) };
  }

  @Roles('college_dean', 'college_secretary', 'department_head')
  @Patch(':id/preferences/:preferenceId')
  async updatePreference(
    @Param('id') id: string,
    @Param('preferenceId') preferenceId: string,
    @Body() dto: UpdateFacultyPreferenceDto,
    @Req() req: any,
  ) {
    return {
      data: await this.faculty.updatePreference(
        id,
        preferenceId,
        dto,
        req.profile,
      ),
    };
  }

  @Roles('college_dean', 'college_secretary', 'department_head')
  @Delete(':id/preferences/:preferenceId')
  async removePreference(
    @Param('id') id: string,
    @Param('preferenceId') preferenceId: string,
    @Req() req: any,
  ) {
    return this.faculty.removePreference(id, preferenceId, req.profile);
  }

  // ═══════════════════════════════════════════════════════════
  // FACULTY UNAVAILABILITY — must come before @Get(':id')
  // ═══════════════════════════════════════════════════════════

  @Get(':id/unavailability')
  @Roles('college_dean', 'college_secretary', 'department_head')
  async findUnavailability(
    @Param('id') id: string,
    @Query('termId') termId?: string,
  ) {
    const data = await this.faculty.findUnavailability(id, termId);
    return { data };
  }

  @Post(':id/unavailability')
  @Roles('college_dean', 'college_secretary', 'department_head')
  @Auditable({
    action: 'faculty.unavailability.create',
    source: 'Faculty',
  })
  async addUnavailability(
    @Param('id') id: string,
    @Body() dto: CreateFacultyUnavailabilityDto,
    @Req() req: any,
  ) {
    const data = await this.faculty.addUnavailability(id, dto, req.profile);
    return { data };
  }

  @Patch(':id/unavailability/:uid')
  @Roles('college_dean', 'college_secretary', 'department_head')
  @Auditable({
    action: 'faculty.unavailability.update',
    source: 'Faculty',
  })
  async updateUnavailability(
    @Param('id') id: string,
    @Param('uid') uid: string,
    @Body() dto: UpdateFacultyUnavailabilityDto,
    @Req() req: any,
  ) {
    const data = await this.faculty.updateUnavailability(
      id,
      uid,
      dto,
      req.profile,
    );
    return { data };
  }

  @Delete(':id/unavailability/:uid')
  @Roles('college_dean', 'college_secretary', 'department_head')
  @Auditable({
    action: 'faculty.unavailability.delete',
    source: 'Faculty',
  })
  async removeUnavailability(
    @Param('id') id: string,
    @Param('uid') uid: string,
    @Req() req: any,
  ) {
    const data = await this.faculty.removeUnavailability(
      id,
      uid,
      req.profile,
    );
    return { data };
  }

  // ── Generic :id routes ──

  @Get(':id')
  async findOne(@Param('id') id: string) {
    return { data: await this.faculty.findOne(id) };
  }

  @Roles('college_dean', 'college_secretary', 'department_head')
  @Post()
  async create(@Body() dto: CreateFacultyDto, @Req() req: any) {
    return { data: await this.faculty.create(dto, req.profile) };
  }

  @Roles('college_dean', 'college_secretary', 'department_head')
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateFacultyDto,
    @Req() req: any,
  ) {
    return { data: await this.faculty.update(id, dto, req.profile) };
  }

  @Roles('college_dean', 'college_secretary', 'department_head')
  @Patch(':id/toggle-active')
  async toggleActive(@Param('id') id: string, @Req() req: any) {
    return { data: await this.faculty.toggleActive(id, req.profile) };
  }

  @Roles('college_dean', 'college_secretary', 'department_head')
  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req: any) {
    return this.faculty.remove(id, req.profile);
  }
}
