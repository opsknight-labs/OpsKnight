'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod/v3';
import { Button } from '@/components/ui/shadcn/button';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/shadcn/form';
import { Input } from '@/components/ui/shadcn/input';
import { Textarea } from '@/components/ui/shadcn/textarea';
import { createPolicy } from '@/app/(app)/policies/actions';
import { Loader2 } from 'lucide-react';
import { notify } from '@/lib/toast';

const formSchema = z.object({
  name: z.string().min(2, {
    message: 'Policy name must be at least 2 characters.',
  }),
  description: z.string().optional(),
});

export default function PolicyForm() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState<string | null>(null);

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: '',
      description: '',
    },
  });

  function onSubmit(values: z.infer<typeof formSchema>) {
    setSubmitError(null);
    startTransition(async () => {
      const formData = new FormData();
      formData.append('name', values.name);
      if (values.description) {
        formData.append('description', values.description);
      }

      try {
        await createPolicy(formData);
        notify.success('Policy created successfully');
      } catch (error) {
        if (
          typeof error === 'object' &&
          error !== null &&
          (('message' in error && error.message === 'NEXT_REDIRECT') ||
            ('digest' in error &&
              typeof error.digest === 'string' &&
              error.digest.startsWith('NEXT_REDIRECT')))
        ) {
          throw error;
        }
        const message = error instanceof Error ? error.message : 'Failed to create policy';
        setSubmitError(message);
        notify.error(message);
      }
    });
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
        <FormField
          control={form.control}
          name="name"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Policy Name</FormLabel>
              <FormControl>
                <Input
                  placeholder="e.g. Database Critical Response"
                  disabled={isPending}
                  {...field}
                />
              </FormControl>
              <FormDescription>A unique name to identify this escalation policy.</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="description"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Description</FormLabel>
              <FormControl>
                <Textarea
                  placeholder="Describe when this policy should be used..."
                  className="resize-none"
                  disabled={isPending}
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        {submitError && (
          <p role="alert" className="text-xs font-medium text-destructive">
            {submitError}
          </p>
        )}

        <div className="flex justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={isPending}
            onClick={() => router.back()}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={isPending}>
            {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
            {isPending ? 'Creating…' : 'Create Policy'}
          </Button>
        </div>
      </form>
    </Form>
  );
}
