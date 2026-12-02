import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { api } from '@/lib/api'
import { formatTimestampToDate } from '@/lib/format'
import { ROLE } from '@/lib/roles'
import {
  getServerErrorMessage,
  getServerErrorStatus,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { ConsoleDialog, DataTable, PageTitle } from './console-ui'

import './console-pages.css'

type Application = {
  id: number
  account_id: number
  applicant_user_id: number
  company_name: string
  credit_code: string
  published_at: number
  status: 'pending' | 'approved' | 'rejected'
}
type Result<T> = { success: boolean; data?: T; message?: string }
type Decision = 'approve' | 'reject'
const applicationsUrl = '/api/domestic/admin/enterprise/applications'

export function DomesticEnterpriseReview() {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  if (user?.role !== ROLE.SUPER_ADMIN) {
    return (
      <p role='alert'>
        {t('Super administrator access required', {
          defaultValue: '仅平台超级管理员可访问',
        })}
      </p>
    )
  }
  return <ReviewQueue key={user.id} reviewerId={user.id} />
}

function ReviewQueue(props: { reviewerId: number }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const queryKey = ['domestic-enterprise-review', props.reviewerId] as const
  const [selected, setSelected] = useState<{
    application: Application
    decision: Decision
  }>()
  const [reason, setReason] = useState('')
  const [feedback, setFeedback] = useState('')
  const queue = useInfiniteQuery({
    queryKey,
    initialPageParam: 0,
    gcTime: 0,
    retry: false,
    queryFn: async ({ pageParam, signal }) => {
      const { data } = await api.get<Result<Application[]>>(applicationsUrl, {
        params: { before_id: pageParam },
        signal,
        skipErrorHandler: true,
      })
      const rows = requireServerSuccess(data).data
      if (!Array.isArray(rows)) throw new Error('Invalid response')
      return rows
    },
    getNextPageParam: (rows) =>
      rows.length === 100 ? rows.at(-1)?.id : undefined,
  })
  const review = useMutation({
    retry: false,
    mutationFn: async (submission: {
      id: number
      decision: Decision
      reason: string
    }) => {
      const { data } = await api.post<Result<Application>>(
        `${applicationsUrl}/${submission.id}/review`,
        { decision: submission.decision, reason: submission.reason },
        { skipErrorHandler: true }
      )
      const result = requireServerSuccess(data).data
      if (
        result?.id !== submission.id ||
        result.status !==
          (submission.decision === 'approve' ? 'approved' : 'rejected')
      ) {
        throw new Error('Invalid response')
      }
    },
    onSuccess: async (_result, submission) => {
      setSelected(undefined)
      setReason('')
      setFeedback(
        submission.decision === 'approve'
          ? t('Application approved', { defaultValue: '申请已通过' })
          : t('Application rejected', { defaultValue: '申请已驳回' })
      )
      await Promise.all([
        client.invalidateQueries({ queryKey }),
        client.invalidateQueries({ queryKey: ['domestic-enterprise'] }),
        client.invalidateQueries({ queryKey: ['domestic-workspace'] }),
        client.invalidateQueries({ queryKey: ['domestic-workspaces'] }),
        client.invalidateQueries({ queryKey: ['domestic-scoped-workspace'] }),
      ])
    },
    onError: async (error) => {
      if (getServerErrorStatus(error) === 409) {
        setSelected(undefined)
        setReason('')
        setFeedback(
          t('The application has already been reviewed.', {
            defaultValue: '该申请已被审核。',
          })
        )
        await client.invalidateQueries({ queryKey })
      }
    },
  })
  function open(application: Application, decision: Decision) {
    review.reset()
    setReason('')
    setFeedback('')
    setSelected({ application, decision })
  }
  function close() {
    if (!review.isPending) {
      setSelected(undefined)
      setReason('')
      review.reset()
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!selected || review.isPending) {
      return
    }
    const trimmed = reason.trim()
    if (
      selected.decision === 'reject' &&
      (trimmed.length === 0 || [...trimmed].length > 300)
    ) {
      return
    }
    review.mutate({
      id: selected.application.id,
      decision: selected.decision,
      reason: selected.decision === 'reject' ? trimmed : '',
    })
  }
  const applications = queue.data?.pages.flat() ?? []
  return (
    <section className='dc'>
      <PageTitle
        title={t('Enterprise verification reviews', {
          defaultValue: '企业认证审核',
        })}
        description={t(
          'Check submitted business details against independent evidence before approving.',
          {
            defaultValue:
              '批准前，请根据独立核验材料核对企业名称和统一社会信用代码。',
          }
        )}
      />
      {feedback && (
        <p className='dc-callout' role='status'>
          {feedback}
        </p>
      )}
      {queue.isError && (
        <p className='dc-callout' role='alert'>
          {getServerErrorMessage(queue.error)}{' '}
          <Button
            variant='outline'
            size='sm'
            onClick={() => void queue.refetch()}
          >
            {t('Retry')}
          </Button>
        </p>
      )}
      {queue.isPending && <p role='status'>{t('Loading…')}</p>}
      {queue.data && (
        <DataTable
          headers={[
            t('Company name', { defaultValue: '企业名称' }),
            t('Applicant user ID', { defaultValue: '申请人用户 ID' }),
            t('Account ID'),
            t('Submitted at', { defaultValue: '提交时间' }),
            t('Actions'),
          ]}
          empty={t('No pending applications', {
            defaultValue: '暂无待审核申请',
          })}
          rows={applications.map((application) => ({
            id: String(application.id),
            cells: [
              <div key='company' className='grid min-w-48 gap-1'>
                <strong className='wrap-anywhere whitespace-normal'>
                  {application.company_name}
                </strong>
                <code className='text-muted-foreground text-xs'>
                  {application.credit_code}
                </code>
              </div>,
              application.applicant_user_id,
              application.account_id,
              formatTimestampToDate(application.published_at),
              <div key='actions' className='dc-actions'>
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => open(application, 'approve')}
                >
                  {t('Approve', { defaultValue: '批准' })}
                </Button>
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => open(application, 'reject')}
                >
                  {t('Reject', { defaultValue: '驳回' })}
                </Button>
              </div>,
            ],
          }))}
        />
      )}
      {queue.hasNextPage && (
        <Button
          variant='outline'
          disabled={queue.isFetchingNextPage}
          onClick={() => void queue.fetchNextPage()}
        >
          {t('Load more', { defaultValue: '加载更多' })}
        </Button>
      )}
      {selected && (
        <ConsoleDialog
          open
          title={
            selected.decision === 'approve'
              ? t('Approve enterprise verification', {
                  defaultValue: '批准企业认证',
                })
              : t('Reject enterprise verification', {
                  defaultValue: '驳回企业认证',
                })
          }
          close={close}
        >
          <form onSubmit={submit}>
            <dl className='grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm'>
              <dt>{t('Company name', { defaultValue: '企业名称' })}</dt>
              <dd>{selected.application.company_name}</dd>
              <dt>
                {t('Unified social credit code', {
                  defaultValue: '统一社会信用代码',
                })}
              </dt>
              <dd className='font-mono break-all'>
                {selected.application.credit_code}
              </dd>
              <dt>
                {t('Applicant user ID', { defaultValue: '申请人用户 ID' })}
              </dt>
              <dd>{selected.application.applicant_user_id}</dd>
              <dt>{t('Account ID')}</dt>
              <dd>{selected.application.account_id}</dd>
            </dl>
            {selected.decision === 'approve' ? (
              <p>
                {t(
                  'Approval immediately upgrades this account to an enterprise account.',
                  { defaultValue: '批准后，该账户立即升级为企业账户。' }
                )}
              </p>
            ) : (
              <div>
                <Label htmlFor='domestic-review-reason'>
                  {t('Reason for rejection', { defaultValue: '驳回原因' })}
                </Label>
                <Textarea
                  id='domestic-review-reason'
                  required
                  rows={3}
                  maxLength={300}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </div>
            )}
            {review.error && (
              <p role='alert'>{getServerErrorMessage(review.error)}</p>
            )}
            <div className='dc-actions'>
              <Button
                type='button'
                variant='outline'
                disabled={review.isPending}
                onClick={close}
              >
                {t('Cancel')}
              </Button>
              <Button
                type='submit'
                className='dc-primary'
                disabled={
                  review.isPending ||
                  (selected.decision === 'reject' && !reason.trim())
                }
              >
                {selected.decision === 'approve'
                  ? t('Verify and approve', { defaultValue: '已核实，批准' })
                  : t('Confirm rejection', { defaultValue: '确认驳回' })}
              </Button>
            </div>
          </form>
        </ConsoleDialog>
      )}
    </section>
  )
}
