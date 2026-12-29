import {
  Field,
  FieldDescription,
  FieldLabel,
} from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"

/** A list of the provider's models, or a text field when it didn't return any. */
export function ModelField({
  id,
  models,
  value,
  onChange,
}: {
  id: string
  models: string[]
  value: string
  onChange: (model: string) => void
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>Model</FieldLabel>
      {models.length > 0 ? (
        <NativeSelect
          id={id}
          className="w-full"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          required
        >
          <NativeSelectOption value="">Choose a model</NativeSelectOption>
          {models.map((model) => (
            <NativeSelectOption key={model} value={model}>
              {model}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      ) : (
        <>
          <Input
            id={id}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            maxLength={200}
            required
          />
          <FieldDescription>
            The provider didn&apos;t list any models. Enter a model ID.
          </FieldDescription>
        </>
      )}
    </Field>
  )
}
