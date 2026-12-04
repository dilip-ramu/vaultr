import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import DownloadsClient from '@/components/downloads/DownloadsClient'
import BackupCard from '@/components/setup/BackupCard'

export const dynamic = 'force-dynamic'

export default async function SetupExportTabPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  return (
    <div className="w-full px-4 sm:px-6 lg:px-8 py-8">
      <BackupCard />
      <div className="mt-6"><DownloadsClient /></div>
    </div>
  )
}
