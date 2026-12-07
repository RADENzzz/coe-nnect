import { validate } from 'class-validator';
import { CreateSectionDto } from '../src/modules/sections/dto/create-section.dto';

describe('CreateSectionDto', () => {
  const createDto = (studentCount?: number) =>
    Object.assign(new CreateSectionDto(), {
      sectionCode: 'CPE-1A',
      ...(studentCount !== undefined ? { studentCount } : {}),
    });

  it('requires a total population', async () => {
    const errors = await validate(createDto());

    expect(errors.some((error) => error.property === 'studentCount')).toBe(
      true,
    );
  });

  it('accepts a zero population', async () => {
    const errors = await validate(createDto(0));

    expect(errors).toHaveLength(0);
  });

  it.each([-1, 1.5])('rejects invalid population %s', async (studentCount) => {
    const errors = await validate(createDto(studentCount));

    expect(errors.some((error) => error.property === 'studentCount')).toBe(
      true,
    );
  });
});
