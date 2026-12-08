
import { PrismaClient } from '../../src/generated/prisma/client';

const careers: {
  areaCode: string;
  name: string;
}[] = [
  // AREA A - Ciencias de la vida y la salud
  { areaCode: 'A', name: 'CC. Biológicas' },
  { areaCode: 'A', name: 'Enfermería' },
  { areaCode: 'A', name: 'Farmacia y Bioquímica' },
  { areaCode: 'A', name: 'Medicina' },
  { areaCode: 'A', name: 'Microbiología y Parasitología' },
  { areaCode: 'A', name: 'Biología Pesquera' },
  { areaCode: 'A', name: 'Estomatología' },

  // AREA B - Ciencias básicas y tecnológicas
  { areaCode: 'B', name: 'Estadística' },
  { areaCode: 'B', name: 'Física' },
  { areaCode: 'B', name: 'Ingeniería Industrial' },
  { areaCode: 'B', name: 'Ingeniería Mecánica' },
  { areaCode: 'B', name: 'Ingeniería Metalúrgica' },
  { areaCode: 'B', name: 'Ingeniería Química' },
  { areaCode: 'B', name: 'Matemáticas' },
  { areaCode: 'B', name: 'Zootecnia' },
  { areaCode: 'B', name: 'Ingeniería Agrícola' },
  { areaCode: 'B', name: 'Ingeniería Agroindustrial' },
  { areaCode: 'B', name: 'Informática' },
  { areaCode: 'B', name: 'Ingeniería Agronómica' },
  { areaCode: 'B', name: 'Ingeniería de Sistemas' },
  { areaCode: 'B', name: 'Ingeniería de Minas' },
  { areaCode: 'B', name: 'Ingeniería de Materiales' },
  { areaCode: 'B', name: 'Ingeniería Mecatrónica' },
  { areaCode: 'B', name: 'Ingeniería Ambiental' },
  { areaCode: 'B', name: 'Ingeniería Civil' },
  { areaCode: 'B', name: 'Arquitectura y Urbanismo' },

  // AREA C - Ciencias de la persona
  { areaCode: 'C', name: 'Antropología' },
  { areaCode: 'C', name: 'Arqueología' },
  { areaCode: 'C', name: 'Derecho y CC.PP' },
  { areaCode: 'C', name: 'Trabajo Social' },
  { areaCode: 'C', name: 'Turismo' },
  { areaCode: 'C', name: 'Educación Inicial' },
  { areaCode: 'C', name: 'Educación Primaria' },
  { areaCode: 'C', name: 'CC. de la Comunicación' },
  { areaCode: 'C', name: 'Historia' },
  { areaCode: 'C', name: 'CC. Políticas y Gobierno' },
  { areaCode: 'C', name: 'Educación Secundaria: Filosofía' },
  { areaCode: 'C', name: 'Educación Secundaria: Matemática' },
  { areaCode: 'C', name: 'Educación Secundaria: Lenguaje' },
  { areaCode: 'C', name: 'Educación Secundaria: Idiomas' },
  { areaCode: 'C', name: 'Educación Secundaria: Historia' },

  // AREA D - Ciencias económicas
  { areaCode: 'D', name: 'Administración' },
  { areaCode: 'D', name: 'Contabilidad y Finanzas' },
  { areaCode: 'D', name: 'Economía' },
];

export async function seedCareers(prisma: PrismaClient) {
  const areas = await prisma.area.findMany({
    select: {
      id: true,
      code: true,
    },
  });

  const areaMap = new Map(
    areas.map((area) => [area.code, area.id]),
  );

  const data = careers.map((career) => {
    const areaId = areaMap.get(career.areaCode);

    if (areaId === undefined) {
      throw new Error(
        `Area no encontrada: ${career.areaCode}`,
      );
    }

    return {
      areaId,
      name: career.name,
    };
  });

  const result = await prisma.career.createMany({
    data,
    skipDuplicates: true,
  });

  console.log(
    `Careers: ${result.count} inserted / ${careers.length} configured`,
  );
}
