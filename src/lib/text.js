/** Texto para buscar: minúsculas y sin tildes ("Enfermería" = "enfermeria"). */
export const fold = (x) => String(x ?? '').toLocaleLowerCase('es').normalize('NFD').replace(/[̀-ͯ]/g, '');
