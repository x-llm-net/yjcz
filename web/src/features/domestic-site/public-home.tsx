import { ArrowUpRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { buttonVariants } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuthStore } from '@/stores/auth-store'

import { domesticBrandName } from './brand'
import educationArt from './home-images/education.jpg'
import hardwareArt from './home-images/hardware.jpg'
import internetArt from './home-images/internet.jpg'
import supportArt from './home-images/support.jpg'
import workplaceArt from './home-images/workplace.jpg'
import { HomepageCarousel } from './homepage-carousel'
import { homepageFeaturedModel } from './homepage-slides'
import { modelHref, type PublicModel } from './public-models'
import { PublicPromotionShowcase } from './public-promotions'

import './public-home.css'

export function PublicHome(props: {
  models: PublicModel[]
  notice: React.ReactNode
}) {
  const { t } = useTranslation()
  const signedIn = useAuthStore((state) => Boolean(state.auth.user))
  const consoleHref = signedIn
    ? '/portal/account'
    : '/sign-in?redirect=%2Fportal%2Faccount'
  const featured = [homepageFeaturedModel, 'deepseek-v4-pro'].flatMap((id) => {
    const model = props.models.find((entry) => entry.id === id)
    return model ? [model] : []
  })
  return (
    <main className='domestic-homepage'>
      <HomepageCarousel
        models={props.models}
        notice={
          <PublicPromotionShowcase models={props.models} placement='home' />
        }
      />
      <section
        className='section home-wrap'
        id='services'
        aria-labelledby='services-title'
      >
        <div className='section-head'>
          <h2 id='services-title'>
            {t('From model selection to integration')}
          </h2>
        </div>
        <div className='platform-layout'>
          <article className='platform-model'>
            <h3>{t('Domestic model services')}</h3>
            <p>{t('Choose a model for your task and try it online.')}</p>
            <div className='featured-models'>
              {featured.map((model) => (
                <a key={model.id} href={modelHref(model.id)}>
                  <strong>{model.name}</strong>
                  <span>
                    {model.id === homepageFeaturedModel
                      ? t('Frequent conversations and content generation')
                      : t('Complex analysis and reasoning')}
                  </span>
                  <ArrowUpRight className='model-arrow' aria-hidden='true' />
                </a>
              ))}
            </div>
            {featured.length === 0 && props.notice}
            <a className='text-link' href='/portal/models'>
              {t('View models and pricing')}
              <ArrowUpRight size={16} aria-hidden='true' />
            </a>
          </article>
          <div className='service-actions'>
            <a href='/portal/playground'>
              <div>
                <h3>{t('Try models online')}</h3>
                <p>
                  {t('Compare how models perform on the same business task.')}
                </p>
              </div>
              <ArrowUpRight size={16} aria-hidden='true' />
            </a>
            <a href={consoleHref}>
              <div>
                <h3>{t('Enterprise project management')}</h3>
                <p>
                  {t(
                    'Assign projects to teams and manage members, keys, and usage.'
                  )}
                </p>
              </div>
              <ArrowUpRight size={16} aria-hidden='true' />
            </a>
          </div>
        </div>
      </section>

      <section
        className='section advantages'
        aria-labelledby='advantages-title'
      >
        <div className='home-wrap'>
          <div className='section-head'>
            <h2 id='advantages-title'>
              {t('Why choose {{brand}}', { brand: domesticBrandName })}
            </h2>
          </div>
          <div className='advantage-grid'>
            <article className='advantage-primary'>
              <div className='advantage-copy'>
                <h3>{t('Separate projects, one enterprise account')}</h3>
                <p>
                  {t(
                    'Give teams their own projects and keys, track usage by project, and pay from one enterprise account.'
                  )}
                </p>
                <p>
                  {t(
                    'Set monthly limits for individual members to manage team spending.'
                  )}
                </p>
                <a className='text-link' href={consoleHref}>
                  {t('Open console')}
                  <ArrowUpRight size={16} aria-hidden='true' />
                </a>
              </div>
              <div className='workspace-preview'>
                <div className='preview-header'>
                  <strong>{t('Project usage')}</strong>
                  <span>{t('Illustrative example')}</span>
                </div>
                <div className='preview-project'>
                  <span>{t('Intelligent customer support')}</span>
                  <span>{t('Request logs and usage details')}</span>
                </div>
                <div className='preview-project'>
                  <span>{t('Content operations')}</span>
                  <span>{t('Request logs and usage details')}</span>
                </div>
                <div className='preview-footer'>
                  <span>{t('Billing account')}</span>
                  <strong>{t('Centralized enterprise billing')}</strong>
                </div>
              </div>
            </article>
            <article className='advantage-detail'>
              <h3>{t('One API for different tasks')}</h3>
              <p>
                {t(
                  'Use different models for everyday questions and complex analysis while managing keys by project.'
                )}
              </p>
              <div className='advantage-facts'>
                <span>{t('Unified model API')}</span>
                <span>{t('Project keys')}</span>
              </div>
              <a className='text-link' href='/portal/docs'>
                {t('View integration docs')}
                <ArrowUpRight size={16} aria-hidden='true' />
              </a>
            </article>
            <article className='advantage-detail advantage-pricing'>
              <h3>{t('Pay for actual usage')}</h3>
              <p>
                {t(
                  'Check input, output, and cache rates before you choose a model, including time-based rates when available.'
                )}
              </p>
              <div className='advantage-facts'>
                <span>{t('Input')}</span>
                <span>{t('Output')}</span>
                <span>{t('Cache')}</span>
              </div>
              <a
                className='text-link'
                href={
                  featured[0]
                    ? `${modelHref(featured[0].id)}#pricing`
                    : '/portal/models'
                }
              >
                {t('View pricing example')}
                <ArrowUpRight size={16} aria-hidden='true' />
              </a>
            </article>
          </div>
        </div>
      </section>

      <section
        className='section scenes'
        id='solutions'
        aria-labelledby='solutions-title'
      >
        <div className='home-wrap'>
          <div className='section-head'>
            <h2 id='solutions-title'>
              {t('Flexible AI solutions across industries')}
            </h2>
          </div>
          <Tabs defaultValue='internet'>
            <TabsList
              className='scene-tabs'
              variant='line'
              aria-label={t('Industry solutions')}
            >
              <TabsTrigger
                value='internet'
                aria-label={t('Internet and software')}
              >
                <span>{t('Internet and software')}</span>
                <span aria-hidden='true'>{t('Software')}</span>
              </TabsTrigger>
              <TabsTrigger
                value='commerce'
                aria-label={t('Commerce and retail')}
              >
                <span>{t('Commerce and retail')}</span>
                <span aria-hidden='true'>{t('Retail')}</span>
              </TabsTrigger>
              <TabsTrigger
                value='work'
                aria-label={t('Workplace productivity')}
              >
                <span>{t('Workplace productivity')}</span>
                <span aria-hidden='true'>{t('Office')}</span>
              </TabsTrigger>
              <TabsTrigger
                value='education'
                aria-label={t('Education and training')}
              >
                <span>{t('Education and training')}</span>
                <span aria-hidden='true'>{t('Education')}</span>
              </TabsTrigger>
              <TabsTrigger value='hardware'>{t('AI hardware')}</TabsTrigger>
            </TabsList>
            <TabsContent className='scenario' value='internet'>
              <div className='scene-feature'>
                <div className='scene-copy'>
                  <h3>{t('Integrate domestic models into AI products')}</h3>
                  <p>
                    {t(
                      'Power conversational apps, agent teams, and short-drama tools with dialogue, reasoning, and text generation.'
                    )}
                  </p>
                </div>
                <img
                  src={internetArt}
                  alt=''
                  width={1536}
                  height={1024}
                  loading='lazy'
                />
              </div>
              <div className='scene-examples'>
                <div>
                  <h4>{t('Intelligent conversational apps')}</h4>
                  <p>
                    {t(
                      'Support multi-turn dialogue, role interactions, and domain-specific Q&A.'
                    )}
                  </p>
                </div>
                <div>
                  <h4>{t('Agent teams')}</h4>
                  <p>
                    {t(
                      'Let agents divide research, task planning, and report drafting.'
                    )}
                  </p>
                </div>
                <div>
                  <h4>{t('AI-assisted short drama production')}</h4>
                  <p>
                    {t('Draft scripts, character profiles, and storyboards.')}
                  </p>
                </div>
              </div>
            </TabsContent>
            <TabsContent className='scenario' value='commerce'>
              <div className='scene-feature'>
                <div className='scene-copy'>
                  <h3>{t('Merchandising and after-sales service')}</h3>
                  <p>
                    {t(
                      'Integrate text generation and classification with your product, support, and after-sales workflows.'
                    )}
                  </p>
                </div>
                <img
                  src={supportArt}
                  alt=''
                  width={1536}
                  height={1024}
                  loading='lazy'
                />
              </div>
              <div className='scene-examples'>
                <div>
                  <h4>{t('Product copy')}</h4>
                  <p>
                    {t(
                      'Turn product specifications into on-brand copy for listings and channels.'
                    )}
                  </p>
                </div>
                <div>
                  <h4>{t('Digital avatar reception')}</h4>
                  <p>
                    {t(
                      'Use a digital avatar to respond to inbound inquiries from channels such as Douyin and Xiaohongshu, answer common questions, and note what customers are interested in. Follow up on WeChat when customers want to continue the conversation.'
                    )}
                  </p>
                </div>
                <div>
                  <h4>{t('After-sales tickets')}</h4>
                  <p>
                    {t(
                      'Classify returns and shipping issues and summarize tickets for review.'
                    )}
                  </p>
                </div>
              </div>
            </TabsContent>
            <TabsContent className='scenario' value='work'>
              <div className='scene-feature'>
                <div className='scene-copy'>
                  <h3>{t('Enterprise knowledge and collaboration')}</h3>
                  <p>
                    {t(
                      'Use your existing business context and documents to answer questions, summarize, and draft.'
                    )}
                  </p>
                </div>
                <img
                  src={workplaceArt}
                  alt=''
                  width={1536}
                  height={1024}
                  loading='lazy'
                />
              </div>
              <div className='scene-examples'>
                <div>
                  <h4>{t('Internal knowledge Q&A')}</h4>
                  <p>
                    {t(
                      'Answer employee questions using policies, manuals, and procedures.'
                    )}
                  </p>
                </div>
                <div>
                  <h4>{t('Meetings and reports')}</h4>
                  <p>
                    {t(
                      'Extract decisions and action items from transcripts or draft reports from scattered notes.'
                    )}
                  </p>
                </div>
                <div>
                  <h4>{t('Workflow assistance')}</h4>
                  <p>
                    {t(
                      'Identify missing application details and draft follow-ups for existing review workflows.'
                    )}
                  </p>
                </div>
              </div>
            </TabsContent>
            <TabsContent className='scenario' value='education'>
              <div className='scene-feature'>
                <div className='scene-copy'>
                  <h3>{t('Course support and job training')}</h3>
                  <p>
                    {t(
                      'Add Q&A, exercises, and job training to learning products using existing materials.'
                    )}
                  </p>
                </div>
                <img
                  src={educationArt}
                  alt=''
                  width={1536}
                  height={1024}
                  loading='lazy'
                />
              </div>
              <div className='scene-examples'>
                <div>
                  <h4>{t('Course Q&A')}</h4>
                  <p>
                    {t(
                      'Explain concepts from assigned readings with examples and hints.'
                    )}
                  </p>
                </div>
                <div>
                  <h4>{t('Exercises and explanations')}</h4>
                  <p>
                    {t(
                      'Draft questions, answers, and explanations for teachers to review.'
                    )}
                  </p>
                </div>
                <div>
                  <h4>{t('Job training')}</h4>
                  <p>
                    {t(
                      'Convert manuals and procedures into practice scenarios for new hires.'
                    )}
                  </p>
                </div>
              </div>
            </TabsContent>
            <TabsContent className='scenario' value='hardware'>
              <div className='scene-feature'>
                <div className='scene-copy'>
                  <h3>{t('Smart terminals and specialized devices')}</h3>
                  <p>
                    {t(
                      'Work with our hardware partner on device design, cloud model integration, system testing, and delivery.'
                    )}
                  </p>
                </div>
                <img
                  src={hardwareArt}
                  alt=''
                  width={1536}
                  height={1024}
                  loading='lazy'
                />
                <span className='image-caption'>{t('Hardware concept')}</span>
              </div>
              <div className='scene-examples'>
                <div>
                  <h4>{t('Interactive toys and IP partnerships')}</h4>
                  <p>
                    {t(
                      'We work with our hardware partner to bring characters to life through voice dialogue and interactive content for collectible figures, ornaments, and toys. We support brands and IP owners from design and prototype validation through hardware and software delivery.'
                    )}
                  </p>
                </div>
                <div>
                  <h4>{t('Conversational devices')}</h4>
                  <p>
                    {t(
                      'Add conversational input and responses to desktop devices and kiosks.'
                    )}
                  </p>
                </div>
                <div>
                  <h4>{t('Device integration')}</h4>
                  <p>
                    {t(
                      'Assess device and cloud responsibilities, integrate interfaces, and test prototypes.'
                    )}
                  </p>
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </section>

      <section className='closing' aria-labelledby='closing-title'>
        <div className='home-wrap closing-inner'>
          <div>
            <h2 id='closing-title'>{t('Choose a model for your business')}</h2>
            <p>
              {t(
                'Browse available models and rates, or compare their responses online.'
              )}
            </p>
          </div>
          <div className='closing-actions'>
            <a
              className={buttonVariants({ className: 'button-strong' })}
              href='/portal/models'
            >
              {t('View models and pricing')}
              <ArrowUpRight size={16} aria-hidden='true' />
            </a>
            <a
              className={buttonVariants({
                variant: 'outline',
                className: 'button-outline',
              })}
              href='/portal/playground'
            >
              {t('Try models online')}
              <ArrowUpRight size={16} aria-hidden='true' />
            </a>
          </div>
        </div>
      </section>
    </main>
  )
}
