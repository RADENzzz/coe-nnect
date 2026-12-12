import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Department } from '../departments/entities/department.entity';
import type { IdpDepartmentCatalogEntry } from './idp.types';

@Injectable()
export class IdpDepartmentCatalogService {
  constructor(
    @InjectRepository(Department)
    private readonly departments: Repository<Department>,
  ) {}

  async listDepartments(
    includeInactive = false,
  ): Promise<IdpDepartmentCatalogEntry[]> {
    const rows = await this.departments.find({
      where: includeInactive ? undefined : { isActive: true },
      order: { deptName: 'ASC' },
    });

    return rows.map((department) => ({
      dept_id: String(department.deptId),
      dept_code: department.deptCode,
      dept_name: department.deptName,
      description: department.description,
      is_active: department.isActive,
    }));
  }
}
