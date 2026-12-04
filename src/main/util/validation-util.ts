import { type z } from 'zod'

export class ValidationUtil {
  parse<Schema extends z.ZodType>(params: { schema: Schema; value: unknown }): z.infer<Schema> {
    const { schema, value } = params
    const parsed = schema.safeParse(value)
    if (!parsed.success) {
      throw new Error(`Invalid payload: ${this._summarizeIssues({ issues: parsed.error.issues })}`)
    }

    return parsed.data
  }

  protected _summarizeIssues(params: { issues: z.core.$ZodIssue[] }): string {
    const { issues } = params
    const summaries = issues.map((issue) => {
      const path = issue.path.map(String).join('.')
      if (path === '') {
        return issue.code
      }

      return `${path}: ${issue.code}`
    })

    return summaries.join(', ')
  }
}
